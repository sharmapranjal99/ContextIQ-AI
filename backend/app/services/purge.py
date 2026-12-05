"""Deletion helpers that keep MongoDB, GridFS and ChromaDB synchronised."""
from __future__ import annotations

import logging

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.database.mongo import mongo
from app.rag.retrievers import bm25_cache
from app.rag.vector_store import vector_store
from app.utils.common import utcnow

logger = logging.getLogger("contextiq.purge")


async def _delete_gridfs(file_id) -> None:
    if file_id is None or mongo.files is None:
        return
    try:
        await mongo.files.delete(file_id)
    except Exception:  # already gone
        pass


async def bump_index_version(db: AsyncDatabase, kb_id: ObjectId) -> None:
    """Invalidate BM25 + response caches that depend on this knowledge base."""
    await db.knowledge_bases.update_one({"_id": kb_id}, {"$inc": {"index_version": 1},
                                                         "$set": {"updated_at": utcnow()}})


async def delete_document_data(db: AsyncDatabase, doc: dict) -> None:
    doc_id = doc["_id"]
    await vector_store.adelete_where({"document_id": str(doc_id)})
    await db.document_chunks.delete_many({"document_id": doc_id})
    # remove this document from any experiment indexes as well
    async for exp in db.index_experiments.find({"knowledge_base_id": doc["knowledge_base_id"]},
                                               {"collection": 1}):
        try:
            await vector_store.adelete_where({"document_id": str(doc_id)}, exp["collection"])
        except Exception:
            logger.warning("Could not purge doc %s from experiment %s", doc_id, exp["_id"])
    await db.experiment_chunks.delete_many({"document_id": doc_id})
    await db.indexing_jobs.update_many(
        {"document_id": doc_id, "status": {"$in": ["queued", "running"]}},
        {"$set": {"status": "failed", "error": "Document deleted", "finished_at": utcnow()}})
    await _delete_gridfs(doc.get("file_id"))
    await db.documents.delete_one({"_id": doc_id})
    await bump_index_version(db, doc["knowledge_base_id"])
    bm25_cache.clear()


async def delete_experiment(db: AsyncDatabase, exp: dict) -> None:
    await db.experiment_chunks.delete_many({"experiment_id": exp["_id"]})
    vector_store.drop_collection(exp["collection"])
    await db.index_experiments.delete_one({"_id": exp["_id"]})


async def delete_knowledge_base_data(db: AsyncDatabase, kb: dict) -> None:
    async for doc in db.documents.find({"knowledge_base_id": kb["_id"]}):
        await delete_document_data(db, doc)
    async for exp in db.index_experiments.find({"knowledge_base_id": kb["_id"]}):
        await delete_experiment(db, exp)
    ds_ids = [d["_id"] async for d in db.evaluation_datasets.find(
        {"knowledge_base_id": kb["_id"]}, {"_id": 1})]
    if ds_ids:
        run_ids = [r["_id"] async for r in db.evaluation_runs.find(
            {"dataset_id": {"$in": ds_ids}}, {"_id": 1})]
        await db.evaluation_results.delete_many({"run_id": {"$in": run_ids}})
        await db.evaluation_runs.delete_many({"dataset_id": {"$in": ds_ids}})
        await db.evaluation_datasets.delete_many({"_id": {"$in": ds_ids}})
    await vector_store.adelete_where({"knowledge_base_id": str(kb["_id"])})
    await db.knowledge_bases.delete_one({"_id": kb["_id"]})


async def delete_user_data(db: AsyncDatabase, user: dict) -> None:
    """Account deletion: remove every record and vector belonging to the user."""
    uid = user["_id"]
    async for kb in db.knowledge_bases.find({"user_id": uid}):
        await delete_knowledge_base_data(db, kb)
    await vector_store.adelete_where({"user_id": str(uid)})
    run_ids = [r["_id"] async for r in db.evaluation_runs.find({"user_id": uid}, {"_id": 1})]
    if run_ids:
        await db.evaluation_results.delete_many({"run_id": {"$in": run_ids}})
    for coll in ("conversations", "messages", "query_logs", "feedback", "bookmarks",
                 "notifications", "user_settings", "evaluation_datasets", "evaluation_runs",
                 "refresh_tokens", "password_reset_tokens", "indexing_jobs"):
        await db[coll].delete_many({"user_id": uid})
    if user.get("avatar_file_id") and mongo.avatars is not None:
        try:
            await mongo.avatars.delete(user["avatar_file_id"])
        except Exception:
            pass
    await db.users.delete_one({"_id": uid})
