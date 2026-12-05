from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field, field_validator
from pymongo.errors import DuplicateKeyError

from app.core.deps import DB, CurrentUser
from app.core.exceptions import ConflictError, ValidationAppError
from app.models.enums import DocumentStatus, JobType
from app.services.indexing_worker import worker
from app.repositories.owned import get_owned_kb
from app.services.kb_service import kb_payload, kb_stats
from app.services.purge import delete_knowledge_base_data
from app.utils.common import escape_regex, page_response, paginate_params, serialize, utcnow

router = APIRouter(prefix="/knowledge-bases", tags=["Knowledge Bases"])


class KBCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    color: str = Field(default="indigo", max_length=20)

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Name is required")
        return v


class KBUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    color: str | None = Field(default=None, max_length=20)


@router.get("")
async def list_kbs(user: CurrentUser, db: DB, q: str = "", page: int = 1, page_size: int = 12,
                   status_filter: Literal["all", "empty", "indexing", "indexed", "attention"] =
                   Query("all", alias="status"),
                   sort: Literal["updated", "created", "name"] = "updated"):
    flt: dict = {"user_id": user["_id"]}
    if q.strip():
        flt["$or"] = [{"name": {"$regex": escape_regex(q), "$options": "i"}},
                      {"description": {"$regex": escape_regex(q), "$options": "i"}}]
    sort_spec = {"updated": [("updated_at", -1)], "created": [("created_at", -1)],
                 "name": [("name", 1)]}[sort]
    kbs = await db.knowledge_bases.find(flt).sort(sort_spec).to_list(None)
    stats = await kb_stats(db, user["_id"], [k["_id"] for k in kbs])
    items = [kb_payload(k, stats.get(str(k["_id"]))) for k in kbs]
    if status_filter != "all":
        items = [i for i in items if i["indexing_status"] == status_filter]
    skip, size = paginate_params(page, page_size)
    return page_response(items[skip: skip + size], len(items), page, size)


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_kb(body: KBCreate, user: CurrentUser, db: DB):
    now = utcnow()
    doc = {"user_id": user["_id"], "name": body.name, "description": body.description.strip(),
           "color": body.color, "index_version": 0, "created_at": now, "updated_at": now}
    try:
        res = await db.knowledge_bases.insert_one(doc)
    except DuplicateKeyError as exc:
        raise ConflictError("You already have a knowledge base with this name") from exc
    doc["_id"] = res.inserted_id
    return kb_payload(doc, None)


@router.get("/{kb_id}")
async def get_kb(kb_id: str, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, kb_id)
    stats = (await kb_stats(db, user["_id"], [kb["_id"]])).get(str(kb["_id"]))
    data = kb_payload(kb, stats)
    fmt = [serialize(r) async for r in await db.documents.aggregate([
        {"$match": {"knowledge_base_id": kb["_id"], "user_id": user["_id"]}},
        {"$group": {"_id": "$file_type", "count": {"$sum": 1}}}])]
    data["format_distribution"] = [{"type": r["id"], "count": r["count"]} for r in fmt]
    queries = await db.query_logs.count_documents({"knowledge_base_id": kb["_id"],
                                                   "user_id": user["_id"]})
    data["query_count"] = queries
    data["conversation_count"] = await db.conversations.count_documents(
        {"knowledge_base_id": kb["_id"], "user_id": user["_id"]})
    return data


@router.patch("/{kb_id}")
async def update_kb(kb_id: str, body: KBUpdate, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, kb_id)
    updates = {k: v for k, v in body.model_dump(exclude_none=True).items()}
    if "name" in updates:
        updates["name"] = " ".join(updates["name"].split())
        if not updates["name"]:
            raise ValidationAppError("Name is required")
    if not updates:
        return kb_payload(kb, None)
    updates["updated_at"] = utcnow()
    try:
        await db.knowledge_bases.update_one({"_id": kb["_id"]}, {"$set": updates})
    except DuplicateKeyError as exc:
        raise ConflictError("You already have a knowledge base with this name") from exc
    kb.update(updates)
    stats = (await kb_stats(db, user["_id"], [kb["_id"]])).get(str(kb["_id"]))
    return kb_payload(kb, stats)


@router.delete("/{kb_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_kb(kb_id: str, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, kb_id)
    await delete_knowledge_base_data(db, kb)


@router.post("/{kb_id}/reindex", status_code=status.HTTP_202_ACCEPTED)
async def reindex_kb(kb_id: str, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, kb_id)
    docs = await db.documents.find(
        {"knowledge_base_id": kb["_id"], "user_id": user["_id"],
         "status": {"$in": [DocumentStatus.INDEXED, DocumentStatus.FAILED]}},
        {"_id": 1}).to_list(None)
    jobs = []
    for d in docs:
        await db.documents.update_one({"_id": d["_id"]},
                                      {"$set": {"status": DocumentStatus.UPLOADED,
                                                "failure_reason": None}})
        jobs.append(str(await worker.create_job(user_id=user["_id"],
                                                job_type=JobType.INDEX_DOCUMENT,
                                                document_id=d["_id"],
                                                knowledge_base_id=kb["_id"])))
    return {"queued_jobs": len(jobs), "job_ids": jobs}
