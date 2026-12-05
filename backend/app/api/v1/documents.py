from __future__ import annotations

import asyncio
from pathlib import PurePath
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, File, Form, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from app.config import settings
from app.core.deps import DB, CurrentUser
from app.core.exceptions import ValidationAppError
from app.database.mongo import mongo
from app.models.enums import ACTIVE_DOCUMENT_STATES, SUPPORTED_EXTENSIONS, DocumentStatus, JobType
from app.rag.loader import DocumentLoaderService
from app.rag.vector_store import vector_store
from app.services.indexing_worker import worker
from app.repositories.owned import get_owned_document, get_owned_kb
from app.services.purge import bump_index_version, delete_document_data
from app.utils.common import (escape_regex, page_response, paginate_params, safe_filename,
                              serialize, sha256_bytes, to_object_id, utcnow)

router = APIRouter(prefix="/documents", tags=["Documents"])
_loader = DocumentLoaderService()

MIME = {"pdf": "application/pdf", "txt": "text/plain; charset=utf-8",
        "markdown": "text/markdown; charset=utf-8", "csv": "text/csv; charset=utf-8",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}


def doc_payload(doc: dict, kb_name: str | None = None, full: bool = False) -> dict:
    data = serialize(doc)
    data.pop("user_id", None)
    data.pop("file_id", None)
    if not full:
        data.pop("text_preview", None)
        data.pop("extraction_metadata", None)
    if kb_name is not None:
        data["knowledge_base_name"] = kb_name
    return data


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_documents(user: CurrentUser, db: DB,
                           knowledge_base_id: Annotated[str, Form()],
                           files: Annotated[list[UploadFile], File()]):
    kb = await get_owned_kb(db, user, knowledge_base_id)
    if not files:
        raise ValidationAppError("No files were provided")
    if len(files) > settings.MAX_FILES_PER_UPLOAD:
        raise ValidationAppError(f"At most {settings.MAX_FILES_PER_UPLOAD} files per upload")
    existing = await db.documents.count_documents({"user_id": user["_id"]})
    results = []
    for f in files:
        name = safe_filename(f.filename or "document")
        ext = PurePath(name).suffix.lower()
        file_type = SUPPORTED_EXTENSIONS.get(ext)
        entry = {"file_name": name, "status": "rejected"}
        if not file_type:
            results.append({**entry, "error": "Unsupported file type. Allowed: PDF, TXT, DOCX, "
                                              "Markdown, CSV."})
            continue
        if existing >= settings.MAX_DOCUMENTS_PER_USER:
            results.append({**entry, "error": f"Document limit reached "
                                              f"({settings.MAX_DOCUMENTS_PER_USER})."})
            continue
        data = await f.read(settings.max_upload_bytes + 1)
        if len(data) > settings.max_upload_bytes:
            results.append({**entry, "error": f"File exceeds the {settings.MAX_UPLOAD_SIZE_MB} MB "
                                              "limit."})
            continue
        if not data:
            results.append({**entry, "error": "File is empty."})
            continue
        if not await asyncio.to_thread(_loader.sniff_valid, file_type, data):
            results.append({**entry, "error": "File content does not match its extension or "
                                              "the file is malformed."})
            continue
        file_hash = sha256_bytes(data)
        dup = await db.documents.find_one({"user_id": user["_id"],
                                           "knowledge_base_id": kb["_id"],
                                           "file_hash": file_hash}, {"file_name": 1})
        if dup:
            results.append({**entry, "status": "duplicate", "document_id": str(dup["_id"]),
                            "error": f"Duplicate of existing document “{dup['file_name']}”."})
            continue
        file_id = await mongo.files.upload_from_stream(
            name, data, metadata={"user_id": str(user["_id"]), "content_type": MIME[file_type]})
        now = utcnow()
        doc = {"user_id": user["_id"], "knowledge_base_id": kb["_id"], "file_name": name,
               "original_file_name": name, "file_type": file_type, "file_size": len(data),
               "file_hash": file_hash, "file_id": file_id, "status": DocumentStatus.UPLOADED,
               "failure_reason": None, "chunk_count": 0,
               "chunk_size": settings.DEFAULT_CHUNK_SIZE,
               "chunk_overlap": settings.DEFAULT_CHUNK_OVERLAP,
               "created_at": now, "updated_at": now}
        try:
            res = await db.documents.insert_one(doc)
        except DuplicateKeyError:
            await mongo.files.delete(file_id)
            results.append({**entry, "status": "duplicate", "error": "Duplicate document."})
            continue
        job_id = await worker.create_job(user_id=user["_id"], job_type=JobType.INDEX_DOCUMENT,
                                         document_id=res.inserted_id, knowledge_base_id=kb["_id"])
        await db.knowledge_bases.update_one({"_id": kb["_id"]}, {"$set": {"updated_at": now}})
        existing += 1
        results.append({"file_name": name, "status": "queued", "document_id": str(res.inserted_id),
                        "job_id": str(job_id), "file_size": len(data), "file_type": file_type})
    return {"results": results,
            "accepted": sum(1 for r in results if r["status"] == "queued"),
            "rejected": sum(1 for r in results if r["status"] != "queued")}


@router.get("")
async def list_documents(user: CurrentUser, db: DB, knowledge_base_id: str | None = None,
                         status_filter: str | None = Query(None, alias="status"),
                         file_type: str | None = None, q: str = "",
                         sort: Literal["name", "size", "date", "status"] = "date",
                         order: Literal["asc", "desc"] = "desc", page: int = 1,
                         page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if knowledge_base_id:
        flt["knowledge_base_id"] = to_object_id(knowledge_base_id, "Knowledge base")
    if status_filter and status_filter != "all":
        if status_filter == "processing":
            flt["status"] = {"$in": [str(s) for s in ACTIVE_DOCUMENT_STATES]}
        else:
            flt["status"] = status_filter
    if file_type and file_type != "all":
        flt["file_type"] = file_type
    if q.strip():
        flt["file_name"] = {"$regex": escape_regex(q), "$options": "i"}
    field = {"name": "file_name", "size": "file_size", "date": "created_at",
             "status": "status"}[sort]
    skip, size = paginate_params(page, page_size)
    total = await db.documents.count_documents(flt)
    docs = await db.documents.find(flt, {"text_preview": 0}).sort(
        [(field, 1 if order == "asc" else -1), ("_id", -1)]).skip(skip).limit(size).to_list(None)
    kb_names = {k["_id"]: k["name"] async for k in db.knowledge_bases.find(
        {"_id": {"$in": list({d["knowledge_base_id"] for d in docs})}}, {"name": 1})}
    items = [doc_payload(d, kb_names.get(d["knowledge_base_id"])) for d in docs]
    return page_response(items, total, page, size)


@router.get("/{doc_id}")
async def get_document(doc_id: str, user: CurrentUser, db: DB):
    doc = await get_owned_document(db, user, doc_id)
    kb = await db.knowledge_bases.find_one({"_id": doc["knowledge_base_id"]}, {"name": 1})
    data = doc_payload(doc, kb["name"] if kb else None, full=True)
    job = await db.indexing_jobs.find_one({"document_id": doc["_id"]}, sort=[("created_at", -1)])
    data["latest_job"] = serialize(job) if job else None
    return data


class DocUpdate(BaseModel):
    file_name: str = Field(min_length=1, max_length=150)


@router.patch("/{doc_id}")
async def rename_document(doc_id: str, body: DocUpdate, user: CurrentUser, db: DB):
    doc = await get_owned_document(db, user, doc_id)
    ext = PurePath(doc["file_name"]).suffix
    new = safe_filename(body.file_name)
    if PurePath(new).suffix.lower() != ext.lower():
        new = f"{new}{ext}"
    await db.documents.update_one({"_id": doc["_id"]},
                                  {"$set": {"file_name": new, "updated_at": utcnow()}})
    await db.document_chunks.update_many({"document_id": doc["_id"]},
                                         {"$set": {"file_name": new}})

    def _sync_vectors():
        col = vector_store.collection()
        got = col.get(where={"document_id": str(doc["_id"])}, include=["metadatas"])
        if got["ids"]:
            metas = [{**m, "file_name": new} for m in got["metadatas"]]
            col.update(ids=got["ids"], metadatas=metas)

    await asyncio.to_thread(_sync_vectors)
    await bump_index_version(db, doc["knowledge_base_id"])
    doc["file_name"] = new
    return doc_payload(doc)


@router.delete("/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(doc_id: str, user: CurrentUser, db: DB):
    doc = await get_owned_document(db, user, doc_id)
    await delete_document_data(db, doc)


@router.post("/{doc_id}/reindex", status_code=status.HTTP_202_ACCEPTED)
async def reindex_document(doc_id: str, user: CurrentUser, db: DB):
    doc = await get_owned_document(db, user, doc_id)
    if doc["status"] in ACTIVE_DOCUMENT_STATES and await db.indexing_jobs.find_one(
            {"document_id": doc["_id"], "status": {"$in": ["queued", "running"]}}):
        raise ValidationAppError("This document is already being indexed")
    await db.documents.update_one({"_id": doc["_id"]},
                                  {"$set": {"status": DocumentStatus.UPLOADED,
                                            "failure_reason": None, "updated_at": utcnow()}})
    job_id = await worker.create_job(user_id=user["_id"], job_type=JobType.INDEX_DOCUMENT,
                                     document_id=doc["_id"],
                                     knowledge_base_id=doc["knowledge_base_id"])
    return {"job_id": str(job_id), "status": "queued"}


@router.get("/{doc_id}/chunks")
async def document_chunks(doc_id: str, user: CurrentUser, db: DB, page: int = 1,
                          page_size: int = 20, q: str = ""):
    doc = await get_owned_document(db, user, doc_id)
    flt: dict = {"document_id": doc["_id"], "user_id": user["_id"]}
    if q.strip():
        flt["text"] = {"$regex": escape_regex(q), "$options": "i"}
    skip, size = paginate_params(page, page_size)
    total = await db.document_chunks.count_documents(flt)
    rows = await db.document_chunks.find(flt, {"embedding": 0}).sort("chunk_index", 1).skip(skip).limit(
        size).to_list(None)
    items = [{k: v for k, v in serialize(r).items() if k != "user_id"} for r in rows]
    return page_response(items, total, page, size)


@router.get("/{doc_id}/download")
async def download_document(doc_id: str, user: CurrentUser, db: DB):
    doc = await get_owned_document(db, user, doc_id)
    stream = await mongo.files.open_download_stream(doc["file_id"])

    async def _iter():
        while True:
            chunk = await stream.readchunk()
            if not chunk:
                break
            yield chunk

    disposition = f"attachment; filename*=UTF-8''{quote(doc['file_name'])}"
    return StreamingResponse(_iter(), media_type=MIME.get(doc["file_type"],
                                                          "application/octet-stream"),
                             headers={"Content-Disposition": disposition,
                                      "Content-Length": str(doc["file_size"])})
