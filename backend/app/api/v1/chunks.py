"""Chunk & Embedding Explorer + indexing job status endpoints."""
from __future__ import annotations

import asyncio

import numpy as np
from fastapi import APIRouter, Query

from app.core.deps import DB, CurrentUser
from app.core.exceptions import NotFoundError, ValidationAppError
from app.rag.vector_store import vector_store
from app.repositories.owned import get_owned_kb
from app.utils.common import (escape_regex, page_response, paginate_params, serialize,
                              to_object_id)

router = APIRouter(tags=["Chunks & Jobs"])


def pca_2d(X: np.ndarray) -> tuple[np.ndarray, list[float]]:
    """Principal component analysis via SVD (NumPy only): project onto the two directions
    of greatest variance and report the share of variance each one explains."""
    Xc = X - X.mean(axis=0, keepdims=True)
    U, S, _ = np.linalg.svd(Xc, full_matrices=False)
    coords = U[:, :2] * S[:2]
    var = S**2
    total = float(var.sum()) or 1.0
    return coords, [float(v / total) for v in var[:2]]


def _chunk_out(r: dict) -> dict:
    d = serialize(r)
    d.pop("user_id", None)
    return d


@router.get("/chunks")
async def list_chunks(user: CurrentUser, db: DB, knowledge_base_id: str | None = None,
                      document_id: str | None = None, q: str = "", page: int = 1,
                      page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if knowledge_base_id:
        flt["knowledge_base_id"] = to_object_id(knowledge_base_id, "Knowledge base")
    if document_id:
        flt["document_id"] = to_object_id(document_id, "Document")
    if q.strip():
        flt["text"] = {"$regex": escape_regex(q), "$options": "i"}
    skip, size = paginate_params(page, page_size)
    total = await db.document_chunks.count_documents(flt)
    rows = await db.document_chunks.find(flt, {"embedding": 0}).sort([("created_at", -1), ("document_id", 1),
                                                    ("chunk_index", 1)]).skip(skip).limit(
        size).to_list(None)
    return page_response([_chunk_out(r) for r in rows], total, page, size)


async def _owned_chunk(db, user, chunk_id: str) -> dict:
    row = await db.document_chunks.find_one({"chunk_id": chunk_id, "user_id": user["_id"]},
                                            {"embedding": 0})
    if not row:
        raise NotFoundError("Chunk not found")
    return row


@router.get("/chunks/projection")
async def embedding_projection(user: CurrentUser, db: DB, knowledge_base_id: str,
                               limit: int = Query(400, ge=10, le=1000)):
    """2-D PCA projection of chunk embeddings (dimensionality-reduced view, not the
    original 384-D space)."""
    kb = await get_owned_kb(db, user, knowledge_base_id)
    where = vector_store.scope_filter(str(user["_id"]), str(kb["_id"]))
    got = await asyncio.to_thread(vector_store.get, where, limit, True)
    ids = got.get("ids") or []
    if len(ids) < 3:
        return {"points": [], "explained_variance": None, "total_points": len(ids),
                "message": "At least 3 indexed chunks are needed for a projection."}
    X = np.asarray(got["embeddings"], dtype=np.float32)
    coords, explained = await asyncio.to_thread(pca_2d, X)
    metas = got["metadatas"]
    docs = got["documents"]
    points = [{"chunk_id": ids[i], "x": float(coords[i, 0]), "y": float(coords[i, 1]),
               "document_id": metas[i].get("document_id"), "file_name": metas[i].get("file_name"),
               "chunk_index": metas[i].get("chunk_index"), "preview": (docs[i] or "")[:140]}
              for i in range(len(ids))]
    return {"points": points, "total_points": len(ids),
            "original_dimension": int(X.shape[1]),
            "explained_variance": explained}


@router.get("/chunks/{chunk_id}")
async def get_chunk(chunk_id: str, user: CurrentUser, db: DB,
                    include_embedding: bool = True):
    row = await _owned_chunk(db, user, chunk_id)
    data = _chunk_out(row)
    if include_embedding:
        where = vector_store.scope_filter(str(user["_id"]), str(row["knowledge_base_id"]))
        embs = await vector_store.aget_embeddings([chunk_id], where)
        vec = embs.get(chunk_id)
        if vec is not None:
            data["embedding"] = [round(float(x), 6) for x in vec]
            data["embedding_norm"] = float(np.linalg.norm(vec))
            data["embedding_stats"] = {"min": float(vec.min()), "max": float(vec.max()),
                                       "mean": float(vec.mean())}
    return data


@router.get("/chunks/{chunk_id}/similar")
async def similar_chunks(chunk_id: str, user: CurrentUser, db: DB,
                         top_k: int = Query(5, ge=1, le=20)):
    row = await _owned_chunk(db, user, chunk_id)
    where = vector_store.scope_filter(str(user["_id"]), str(row["knowledge_base_id"]))
    vec = (await vector_store.aget_embeddings([chunk_id], where)).get(chunk_id)
    if vec is None:
        raise ValidationAppError("This chunk has no stored embedding")
    hits = await vector_store.aquery(vec, where, top_k + 1)
    return {"items": [{"chunk_id": h.chunk_id, "similarity": round(h.similarity, 6),
                       "file_name": h.metadata.get("file_name"),
                       "document_id": h.metadata.get("document_id"),
                       "chunk_index": h.metadata.get("chunk_index"),
                       "page_number": h.metadata.get("page_number")
                       if (h.metadata.get("page_number") or -1) > 0 else None,
                       "text": h.text[:500]}
                      for h in hits if h.chunk_id != chunk_id][:top_k]}


@router.get("/jobs")
async def list_jobs(user: CurrentUser, db: DB, status: str | None = None, page: int = 1,
                    page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if status:
        flt["status"] = {"$in": status.split(",")}
    skip, size = paginate_params(page, page_size)
    total = await db.indexing_jobs.count_documents(flt)
    jobs = await db.indexing_jobs.find(flt).sort("created_at", -1).skip(skip).limit(
        size).to_list(None)
    doc_names = {d["_id"]: d["file_name"] async for d in db.documents.find(
        {"_id": {"$in": [j["document_id"] for j in jobs if j.get("document_id")]}},
        {"file_name": 1})}
    items = []
    for j in jobs:
        d = serialize(j)
        d.pop("user_id", None)
        d["file_name"] = doc_names.get(j.get("document_id"))
        items.append(d)
    return page_response(items, total, page, size)


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, user: CurrentUser, db: DB):
    job = await db.indexing_jobs.find_one({"_id": to_object_id(job_id, "Job"),
                                           "user_id": user["_id"]})
    if not job:
        raise NotFoundError("Job not found")
    d = serialize(job)
    d.pop("user_id", None)
    return d
