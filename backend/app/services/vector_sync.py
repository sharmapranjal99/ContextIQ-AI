"""Rebuild the local ChromaDB index from MongoDB, the durable source of truth.

Runs in the background at startup (and from `scripts/rebuild_index.py`). It is
idempotent and streams in small batches, so it is safe on small instances:

  1. Restore: chunks stored in MongoDB with an embedding but missing from ChromaDB
     are upserted (no model needed, no re-embedding).
  2. Backfill: chunks indexed before embeddings were stored in MongoDB get their
     vector copied from ChromaDB into MongoDB when ChromaDB still has it.
  3. Re-index: documents whose chunks have no stored embedding *and* no vector are
     queued for re-indexing from the original file in GridFS.
  4. Orphans: vectors whose chunk no longer exists in MongoDB are removed
     (documents that are currently being indexed are skipped).
  5. Experiments: experiment indexes are restored from their stored embeddings,
     or marked as needing a rebuild when that is not possible.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import numpy as np
from bson import ObjectId
from pymongo import UpdateOne
from pymongo.asynchronous.database import AsyncDatabase

from app.models.enums import ACTIVE_DOCUMENT_STATES, DocumentStatus, JobType
from app.rag.retrievers import bm25_cache
from app.rag.vector_store import MAIN_COLLECTION, chunk_metadata, pack_vector, unpack_vector, vector_store
from app.utils.common import utcnow

logger = logging.getLogger("contextiq.vector_sync")

BATCH = 256
_FIELDS = {"chunk_id": 1, "embedding": 1, "text": 1, "user_id": 1, "knowledge_base_id": 1,
           "document_id": 1, "file_name": 1, "page_number": 1, "chunk_index": 1,
           "embedding_model": 1, "created_at": 1}

status: dict[str, Any] = {"state": "not_started"}


def _all_ids(collection: str) -> set[str]:
    return set(vector_store.collection(collection).get(include=[])["ids"] or [])


async def _upsert_rows(rows: list[dict], collection: str) -> None:
    if not rows:
        return
    vecs = np.vstack([unpack_vector(r["embedding"]) for r in rows])
    await vector_store.aupsert([r["chunk_id"] for r in rows], vecs, [r["text"] for r in rows],
                               [chunk_metadata(r) for r in rows], collection=collection)


async def _sync_main(db: AsyncDatabase, result: dict) -> set[ObjectId]:
    chroma_ids = await asyncio.to_thread(_all_ids, MAIN_COLLECTION)
    mongo_ids: set[str] = set()
    pending: list[dict] = []
    backfill: list[str] = []
    needs_reindex: set[ObjectId] = set()
    async for row in db.document_chunks.find({}, _FIELDS).batch_size(BATCH):
        cid = row["chunk_id"]
        mongo_ids.add(cid)
        has_vec = row.get("embedding") is not None
        if cid in chroma_ids:
            if not has_vec:
                backfill.append(cid)
            continue
        if has_vec:
            pending.append(row)
            if len(pending) >= BATCH:
                await _upsert_rows(pending, MAIN_COLLECTION)
                result["restored"] += len(pending)
                pending = []
        else:
            needs_reindex.add(row["document_id"])
    await _upsert_rows(pending, MAIN_COLLECTION)
    result["restored"] += len(pending)

    # Backfill MongoDB from vectors that only exist in ChromaDB (data indexed before v1.1).
    for i in range(0, len(backfill), BATCH):
        ids = backfill[i:i + BATCH]
        got = await asyncio.to_thread(vector_store.collection().get, ids=ids, include=["embeddings"])
        ops = [UpdateOne({"chunk_id": cid}, {"$set": {"embedding": pack_vector(np.asarray(e))}})
               for cid, e in zip(got["ids"], got["embeddings"])]
        if ops:
            await db.document_chunks.bulk_write(ops, ordered=False)
            result["backfilled"] += len(ops)

    # Remove vectors that no longer have a chunk in MongoDB (skip documents being indexed).
    orphans = list(chroma_ids - mongo_ids)
    if orphans:
        active = {str(d["_id"]) async for d in db.documents.find(
            {"status": {"$in": [str(s) for s in ACTIVE_DOCUMENT_STATES]}}, {"_id": 1})}
        for i in range(0, len(orphans), BATCH):
            ids = orphans[i:i + BATCH]
            got = await asyncio.to_thread(vector_store.collection().get, ids=ids, include=["metadatas"])
            drop = [cid for cid, m in zip(got["ids"], got["metadatas"])
                    if (m or {}).get("document_id") not in active]
            if drop:
                await asyncio.to_thread(vector_store.collection().delete, ids=drop)
                result["orphans_removed"] += len(drop)
    return needs_reindex


async def _requeue(db: AsyncDatabase, doc_ids: set[ObjectId], result: dict) -> None:
    from app.services.indexing_worker import worker

    for doc_id in doc_ids:
        doc = await db.documents.find_one({"_id": doc_id, "status": DocumentStatus.INDEXED},
                                          {"user_id": 1, "knowledge_base_id": 1})
        if not doc:
            continue
        await db.documents.update_one({"_id": doc_id}, {"$set": {"status": DocumentStatus.UPLOADED}})
        await worker.create_job(user_id=doc["user_id"], job_type=JobType.INDEX_DOCUMENT,
                                document_id=doc_id, knowledge_base_id=doc["knowledge_base_id"])
        result["reindex_queued"] += 1


async def _sync_experiments(db: AsyncDatabase, result: dict) -> None:
    async for exp in db.index_experiments.find({"status": "ready"}):
        flt = {"experiment_id": exp["_id"]}
        total = await db.experiment_chunks.count_documents(flt)
        stored = await db.experiment_chunks.count_documents({**flt, "embedding": {"$exists": True}})
        present = await asyncio.to_thread(lambda: vector_store.collection(exp["collection"]).count())
        if present == total:
            continue
        if stored < total:  # built before embeddings were persisted: cannot restore
            await db.index_experiments.update_one({"_id": exp["_id"]}, {"$set": {
                "status": "failed", "error": "The experiment index was lost when the server "
                                             "restarted. Delete it and build it again."}})
            result["experiments_marked_failed"] += 1
            continue
        await asyncio.to_thread(vector_store.drop_collection, exp["collection"])
        batch: list[dict] = []
        async for row in db.experiment_chunks.find(flt, _FIELDS).batch_size(BATCH):
            batch.append(row)
            if len(batch) >= BATCH:
                await _upsert_rows(batch, exp["collection"])
                batch = []
        await _upsert_rows(batch, exp["collection"])
        result["experiments_restored"] += 1


async def sync_vectors(db: AsyncDatabase) -> dict:
    start = time.perf_counter()
    result = {"restored": 0, "backfilled": 0, "orphans_removed": 0, "reindex_queued": 0,
              "experiments_restored": 0, "experiments_marked_failed": 0}
    status.update({"state": "running", "started_at": utcnow().isoformat()})
    try:
        needs_reindex = await _sync_main(db, result)
        await _requeue(db, needs_reindex, result)
        await _sync_experiments(db, result)
        bm25_cache.clear()
        result["seconds"] = round(time.perf_counter() - start, 2)
        status.update({"state": "ready", "result": result, "finished_at": utcnow().isoformat()})
        logger.info("Vector index sync complete: %s", result)
    except Exception as exc:  # search keeps working for whatever is already indexed
        logger.exception("Vector index sync failed")
        status.update({"state": "failed", "error": type(exc).__name__})
    return result
