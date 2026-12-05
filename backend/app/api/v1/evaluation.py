from __future__ import annotations

import csv
import io
import json
import uuid
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, File, Form, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.config import settings
from app.core.deps import DB, CurrentUser
from app.core.exceptions import NotFoundError, ValidationAppError
from app.services.evaluation_service import MAX_GENERATED_QUESTIONS, start_run
from app.repositories.owned import get_owned_kb
from app.utils.common import page_response, paginate_params, serialize, to_object_id, utcnow

router = APIRouter(prefix="/evaluation", tags=["Evaluation"])
MAX_QUESTIONS = 100


class EvalQuestion(BaseModel):
    id: str | None = None
    question: str = Field(min_length=3, max_length=1000)
    expected_answer: str | None = Field(default=None, max_length=4000)
    expected_document_ids: list[str] = Field(default_factory=list, max_length=20)
    expected_chunk_ids: list[str] = Field(default_factory=list, max_length=50)


class DatasetCreate(BaseModel):
    knowledge_base_id: str
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    questions: list[EvalQuestion] = Field(default_factory=list, max_length=MAX_QUESTIONS)


class DatasetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    questions: list[EvalQuestion] | None = Field(default=None, max_length=MAX_QUESTIONS)


class RunCreate(BaseModel):
    dataset_id: str
    mode: Literal["semantic", "keyword", "hybrid"] = "hybrid"
    top_k: int = Field(default=settings.DEFAULT_TOP_K, ge=1, le=20)
    threshold: float | None = Field(default=None, ge=-1, le=1)
    rerank: bool = False
    generate: bool = False
    llm_judge: bool = False
    model: str | None = None
    experiment_id: str | None = None
    label: str | None = Field(default=None, max_length=80)


def _clean(d: dict) -> dict:
    d = serialize(d)
    d.pop("user_id", None)
    return d


async def _normalise_questions(db, user, kb_id: ObjectId, qs: list[EvalQuestion]) -> list[dict]:
    """Keep only expected documents/chunks that belong to this user's knowledge base."""
    doc_ids = {d for q in qs for d in q.expected_document_ids if ObjectId.is_valid(d)}
    owned_docs = {str(d["_id"]) async for d in db.documents.find(
        {"_id": {"$in": [ObjectId(d) for d in doc_ids]}, "user_id": user["_id"],
         "knowledge_base_id": kb_id}, {"_id": 1})}
    chunk_ids = {c for q in qs for c in q.expected_chunk_ids}
    owned_chunks = {c["chunk_id"] async for c in db.document_chunks.find(
        {"chunk_id": {"$in": list(chunk_ids)}, "user_id": user["_id"],
         "knowledge_base_id": kb_id}, {"chunk_id": 1})}
    out = []
    for q in qs:
        out.append({"id": q.id or uuid.uuid4().hex[:12], "question": q.question.strip(),
                    "expected_answer": (q.expected_answer or "").strip() or None,
                    "expected_document_ids": [d for d in q.expected_document_ids
                                              if d in owned_docs],
                    "expected_chunk_ids": [c for c in q.expected_chunk_ids if c in owned_chunks]})
    return out


async def _owned_dataset(db, user, ds_id: str) -> dict:
    ds = await db.evaluation_datasets.find_one({"_id": to_object_id(ds_id, "Dataset"),
                                                "user_id": user["_id"]})
    if not ds:
        raise NotFoundError("Dataset not found")
    return ds


@router.get("/datasets")
async def list_datasets(user: CurrentUser, db: DB, knowledge_base_id: str | None = None):
    flt: dict = {"user_id": user["_id"]}
    if knowledge_base_id:
        flt["knowledge_base_id"] = to_object_id(knowledge_base_id, "Knowledge base")
    rows = await db.evaluation_datasets.find(flt).sort("created_at", -1).to_list(100)
    kb_names = {k["_id"]: k["name"] async for k in db.knowledge_bases.find(
        {"_id": {"$in": [r["knowledge_base_id"] for r in rows]}}, {"name": 1})}
    items = []
    for r in rows:
        d = _clean(r)
        d["question_count"] = len(r.get("questions", []))
        d["knowledge_base_name"] = kb_names.get(r["knowledge_base_id"])
        items.append(d)
    return {"items": items}


@router.post("/datasets", status_code=status.HTTP_201_CREATED)
async def create_dataset(body: DatasetCreate, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, body.knowledge_base_id)
    now = utcnow()
    doc = {"user_id": user["_id"], "knowledge_base_id": kb["_id"], "name": body.name.strip(),
           "description": body.description, "created_at": now, "updated_at": now,
           "questions": await _normalise_questions(db, user, kb["_id"], body.questions)}
    res = await db.evaluation_datasets.insert_one(doc)
    doc["_id"] = res.inserted_id
    return _clean(doc)


@router.post("/datasets/import", status_code=status.HTTP_201_CREATED)
async def import_dataset(user: CurrentUser, db: DB, knowledge_base_id: str = Form(...),
                         name: str = Form(..., max_length=120), file: UploadFile = File(...)):
    """Import questions from CSV (question, expected_answer, expected_document,
    expected_chunk_ids) or JSON (list of question objects)."""
    kb = await get_owned_kb(db, user, knowledge_base_id)
    raw = await file.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024:
        raise ValidationAppError("Import file must be 1 MB or smaller")
    text = raw.decode("utf-8-sig", errors="replace")
    docs_by_name = {d["file_name"].lower(): str(d["_id"]) async for d in db.documents.find(
        {"knowledge_base_id": kb["_id"], "user_id": user["_id"]}, {"file_name": 1})}
    rows: list[dict] = []
    if (file.filename or "").lower().endswith(".json"):
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValidationAppError("Invalid JSON file") from exc
        rows = data if isinstance(data, list) else data.get("questions", [])
    else:
        rows = list(csv.DictReader(io.StringIO(text)))
    questions: list[EvalQuestion] = []
    for r in rows[:MAX_QUESTIONS]:
        if not isinstance(r, dict) or not str(r.get("question", "")).strip():
            continue
        doc_ref = str(r.get("expected_document") or "").strip().lower()
        doc_ids = list(r.get("expected_document_ids") or [])
        if doc_ref and doc_ref in docs_by_name:
            doc_ids.append(docs_by_name[doc_ref])
        chunk_ids = r.get("expected_chunk_ids") or []
        if isinstance(chunk_ids, str):
            chunk_ids = [c.strip() for c in chunk_ids.replace(",", ";").split(";") if c.strip()]
        try:
            questions.append(EvalQuestion(question=str(r["question"]).strip(),
                                          expected_answer=(str(r.get("expected_answer") or "")
                                                           or None),
                                          expected_document_ids=doc_ids,
                                          expected_chunk_ids=chunk_ids))
        except Exception:
            continue
    if not questions:
        raise ValidationAppError("No valid questions found. CSV needs a 'question' column.")
    body = DatasetCreate(knowledge_base_id=knowledge_base_id, name=name, questions=questions)
    return await create_dataset(body, user, db)


@router.get("/datasets/{ds_id}")
async def get_dataset(ds_id: str, user: CurrentUser, db: DB):
    return _clean(await _owned_dataset(db, user, ds_id))


@router.patch("/datasets/{ds_id}")
async def update_dataset(ds_id: str, body: DatasetUpdate, user: CurrentUser, db: DB):
    ds = await _owned_dataset(db, user, ds_id)
    updates: dict = {"updated_at": utcnow()}
    if body.name is not None:
        updates["name"] = body.name.strip()
    if body.description is not None:
        updates["description"] = body.description
    if body.questions is not None:
        updates["questions"] = await _normalise_questions(db, user, ds["knowledge_base_id"],
                                                          body.questions)
    await db.evaluation_datasets.update_one({"_id": ds["_id"]}, {"$set": updates})
    ds.update(updates)
    return _clean(ds)


@router.delete("/datasets/{ds_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataset(ds_id: str, user: CurrentUser, db: DB):
    ds = await _owned_dataset(db, user, ds_id)
    run_ids = [r["_id"] async for r in db.evaluation_runs.find({"dataset_id": ds["_id"]},
                                                               {"_id": 1})]
    await db.evaluation_results.delete_many({"run_id": {"$in": run_ids}})
    await db.evaluation_runs.delete_many({"dataset_id": ds["_id"]})
    await db.evaluation_datasets.delete_one({"_id": ds["_id"]})


@router.post("/runs", status_code=status.HTTP_202_ACCEPTED)
async def create_run(body: RunCreate, user: CurrentUser, db: DB):
    ds = await _owned_dataset(db, user, body.dataset_id)
    if not ds.get("questions"):
        raise ValidationAppError("The dataset has no questions")
    if await db.evaluation_runs.count_documents({"user_id": user["_id"],
                                                 "status": {"$in": ["queued", "running"]}}):
        raise ValidationAppError("Another evaluation is already running. Please wait for it.")
    if body.model and body.model not in settings.model_allowlist:
        raise ValidationAppError("Model is not in the configured free-model allowlist")
    config = body.model_dump(exclude={"dataset_id", "label"})
    doc = {"user_id": user["_id"], "dataset_id": ds["_id"], "dataset_name": ds["name"],
           "knowledge_base_id": ds["knowledge_base_id"], "config": config,
           "label": body.label or f"{body.mode} · k={body.top_k}"
           + (" · rerank" if body.rerank else ""),
           "status": "queued", "progress": 0, "summary": None, "error": None,
           "generation_limit": MAX_GENERATED_QUESTIONS if body.generate else 0,
           "created_at": utcnow()}
    res = await db.evaluation_runs.insert_one(doc)
    start_run(db, res.inserted_id)
    doc["_id"] = res.inserted_id
    return _clean(doc)


@router.get("/runs")
async def list_runs(user: CurrentUser, db: DB, dataset_id: str | None = None, page: int = 1,
                    page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if dataset_id:
        flt["dataset_id"] = to_object_id(dataset_id, "Dataset")
    skip, size = paginate_params(page, page_size)
    total = await db.evaluation_runs.count_documents(flt)
    rows = await db.evaluation_runs.find(flt).sort("created_at", -1).skip(skip).limit(
        size).to_list(None)
    return page_response([_clean(r) for r in rows], total, page, size)


async def _owned_run(db, user, run_id: str) -> dict:
    run = await db.evaluation_runs.find_one({"_id": to_object_id(run_id, "Run"),
                                             "user_id": user["_id"]})
    if not run:
        raise NotFoundError("Evaluation run not found")
    return run


@router.get("/runs/{run_id}")
async def get_run(run_id: str, user: CurrentUser, db: DB):
    run = await _owned_run(db, user, run_id)
    results = await db.evaluation_results.find({"run_id": run["_id"]}).to_list(None)
    data = _clean(run)
    data["results"] = [serialize(r) for r in results]
    return data


@router.delete("/runs/{run_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_run(run_id: str, user: CurrentUser, db: DB):
    run = await _owned_run(db, user, run_id)
    if run["status"] in ("queued", "running"):
        raise ValidationAppError("Cannot delete a run that is still in progress")
    await db.evaluation_results.delete_many({"run_id": run["_id"]})
    await db.evaluation_runs.delete_one({"_id": run["_id"]})


@router.get("/runs/{run_id}/export")
async def export_run(run_id: str, user: CurrentUser, db: DB):
    run = await _owned_run(db, user, run_id)
    buf = io.StringIO()
    w = csv.writer(buf)
    cols = ["question", "relevance_level", "precision_at_k", "recall_at_k", "reciprocal_rank",
            "hit_at_k", "context_relevance", "retrieval_ms", "generation_ms",
            "citation_validity", "answer_similarity", "llm_faithfulness (LLM-estimated)",
            "llm_answer_relevance (LLM-estimated)", "retrieved_documents", "answer",
            "expected_answer", "generation_error"]
    w.writerow(cols)
    async for r in db.evaluation_results.find({"run_id": run["_id"]}):
        w.writerow([r["question"], r.get("relevance_level"), r.get("precision_at_k"),
                    r.get("recall_at_k"), r.get("reciprocal_rank"), r.get("hit_at_k"),
                    r.get("context_relevance"), r.get("retrieval_ms"), r.get("generation_ms"),
                    r.get("citation_validity"), r.get("answer_similarity"),
                    r.get("llm_faithfulness"), r.get("llm_answer_relevance"),
                    "; ".join(x["file_name"] for x in r.get("retrieved", [])),
                    (r.get("answer") or "").replace("\n", " "), r.get("expected_answer"),
                    r.get("generation_error")])
    s = run.get("summary") or {}
    w.writerow([])
    w.writerow(["SUMMARY", json.dumps({**s, "config": run["config"]})])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="evaluation-{run_id}.csv"'})
