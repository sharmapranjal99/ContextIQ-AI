"""Analytics built exclusively from real events via MongoDB aggregation pipelines."""
from __future__ import annotations

from datetime import datetime, timedelta

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.utils.common import utcnow


async def _agg(db: AsyncDatabase, coll: str, pipeline: list) -> list[dict]:
    return [r async for r in await db[coll].aggregate(pipeline)]


def _round(v, n=2):
    return round(v, n) if isinstance(v, (int, float)) else None


async def query_summary(db: AsyncDatabase, match: dict) -> dict:
    rows = await _agg(db, "query_logs", [
        {"$match": match},
        {"$group": {
            "_id": None, "total": {"$sum": 1},
            "failed": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
            "no_context": {"$sum": {"$cond": [{"$eq": ["$status", "no_context"]}, 1, 0]}},
            "avg_retrieval_ms": {"$avg": "$retrieval_ms"},
            "avg_generation_ms": {"$avg": "$generation_ms"},
            "avg_similarity": {"$avg": "$avg_similarity"},
            "prompt_tokens": {"$sum": {"$ifNull": ["$usage.prompt_tokens", 0]}},
            "completion_tokens": {"$sum": {"$ifNull": ["$usage.completion_tokens", 0]}},
            "total_tokens": {"$sum": {"$ifNull": ["$usage.total_tokens", 0]}},
            "token_observations": {"$sum": {"$cond": [
                {"$gt": [{"$ifNull": ["$usage.total_tokens", 0]}, 0]}, 1, 0]}},
        }}])
    r = rows[0] if rows else {}
    # Averages are None (displayed as N/A) when no observations exist — never 0-faked.
    return {
        "total_queries": r.get("total", 0), "failed_queries": r.get("failed", 0),
        "no_context_queries": r.get("no_context", 0),
        "avg_retrieval_ms": _round(r.get("avg_retrieval_ms")),
        "avg_generation_ms": _round(r.get("avg_generation_ms")),
        "avg_similarity": _round(r.get("avg_similarity"), 4),
        "tokens": {"prompt": r.get("prompt_tokens", 0),
                   "completion": r.get("completion_tokens", 0),
                   "total": r.get("total_tokens", 0)} if r.get("token_observations") else None,
    }


async def daily_series(db: AsyncDatabase, coll: str, match: dict, start: datetime,
                       end: datetime, date_field: str = "created_at") -> list[dict]:
    rows = await _agg(db, coll, [
        {"$match": {**match, date_field: {"$gte": start, "$lte": end}}},
        {"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "date": f"${date_field}"}},
                    "count": {"$sum": 1}}}])
    counts = {r["_id"]: r["count"] for r in rows}
    days = (end.date() - start.date()).days
    return [{"date": (start.date() + timedelta(days=i)).isoformat(),
             "count": counts.get((start.date() + timedelta(days=i)).isoformat(), 0)}
            for i in range(days + 1)]


async def analytics(db: AsyncDatabase, user_id: ObjectId, start: datetime, end: datetime,
                    kb_id: ObjectId | None = None, model: str | None = None) -> dict:
    qmatch: dict = {"user_id": user_id, "created_at": {"$gte": start, "$lte": end}}
    if kb_id:
        qmatch["knowledge_base_id"] = kb_id
    if model:
        qmatch["model"] = model
    dmatch: dict = {"user_id": user_id}
    if kb_id:
        dmatch["knowledge_base_id"] = kb_id

    summary = await query_summary(db, qmatch)
    daily = await daily_series(db, "query_logs", {k: v for k, v in qmatch.items()
                                                  if k != "created_at"}, start, end)
    weekly = await _agg(db, "query_logs", [
        {"$match": qmatch},
        {"$group": {"_id": {"$dateToString": {"format": "%G-W%V", "date": "$created_at"}},
                    "count": {"$sum": 1}}}, {"$sort": {"_id": 1}}])
    uploads = await daily_series(db, "documents", dmatch, start, end)
    latency = await _agg(db, "query_logs", [
        {"$match": qmatch},
        {"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at"}},
                    "retrieval": {"$avg": "$retrieval_ms"},
                    "generation": {"$avg": "$generation_ms"},
                    "similarity": {"$avg": "$avg_similarity"}}}, {"$sort": {"_id": 1}}])
    modes = await _agg(db, "query_logs", [{"$match": qmatch},
                                          {"$group": {"_id": "$mode", "count": {"$sum": 1}}}])
    models = await _agg(db, "query_logs", [
        {"$match": {**qmatch, "model": {"$ne": None}}},
        {"$group": {"_id": "$model", "count": {"$sum": 1},
                    "tokens": {"$sum": {"$ifNull": ["$usage.total_tokens", 0]}}}}])
    sources = await _agg(db, "query_logs", [{"$match": qmatch},
                                            {"$group": {"_id": "$source", "count": {"$sum": 1}}}])
    kb_usage = await _agg(db, "query_logs", [
        {"$match": {**qmatch, "knowledge_base_id": {"$ne": None}}},
        {"$group": {"_id": "$knowledge_base_id", "count": {"$sum": 1}}},
        {"$lookup": {"from": "knowledge_bases", "localField": "_id", "foreignField": "_id",
                     "as": "kb"}},
        {"$project": {"count": 1, "name": {"$ifNull": [{"$first": "$kb.name"}, "(deleted)"]}}},
        {"$sort": {"count": -1}}, {"$limit": 10}])
    top_docs = await _agg(db, "query_logs", [
        {"$match": qmatch}, {"$unwind": "$document_ids"},
        {"$group": {"_id": "$document_ids", "count": {"$sum": 1}}},
        {"$sort": {"count": -1}}, {"$limit": 10},
        {"$lookup": {"from": "documents", "localField": "_id", "foreignField": "_id",
                     "as": "doc"}},
        {"$project": {"count": 1, "name": {"$ifNull": [{"$first": "$doc.file_name"},
                                                       "(deleted)"]}}}])
    fb_match: dict = {"user_id": user_id, "updated_at": {"$gte": start, "$lte": end}}
    if kb_id:
        fb_match["knowledge_base_id"] = kb_id
    if model:
        fb_match["model"] = model
    feedback = await _agg(db, "feedback", [{"$match": fb_match},
                                           {"$group": {"_id": "$rating", "count": {"$sum": 1}}}])
    idx_match: dict = {"user_id": user_id, "created_at": {"$gte": start, "$lte": end},
                       "type": "index_document"}
    if kb_id:
        idx_match["knowledge_base_id"] = kb_id
    indexing = await _agg(db, "indexing_jobs", [{"$match": idx_match},
                                                {"$group": {"_id": "$status",
                                                            "count": {"$sum": 1}}}])
    failures = await _agg(db, "query_logs", [
        {"$match": {**qmatch, "status": "failed"}},
        {"$group": {"_id": "$error_code", "count": {"$sum": 1}}}])
    return {
        "range": {"start": start.isoformat(), "end": end.isoformat()},
        "summary": summary,
        "daily_queries": daily,
        "weekly_queries": [{"week": r["_id"], "count": r["count"]} for r in weekly],
        "document_uploads": uploads,
        "latency_trend": [{"date": r["_id"], "retrieval_ms": _round(r["retrieval"]),
                           "generation_ms": _round(r["generation"]),
                           "avg_similarity": _round(r["similarity"], 4)} for r in latency],
        "retrieval_modes": [{"mode": r["_id"] or "unknown", "count": r["count"]} for r in modes],
        "model_usage": [{"model": r["_id"], "count": r["count"], "tokens": r["tokens"]}
                        for r in models],
        "query_sources": [{"source": r["_id"], "count": r["count"]} for r in sources],
        "knowledge_base_usage": [{"id": str(r["_id"]), "name": r["name"], "count": r["count"]}
                                 for r in kb_usage],
        "top_documents": [{"id": str(r["_id"]), "name": r["name"], "count": r["count"]}
                          for r in top_docs],
        "feedback": {r["_id"]: r["count"] for r in feedback},
        "indexing": {r["_id"]: r["count"] for r in indexing},
        "failures": [{"code": r["_id"] or "unknown", "count": r["count"]} for r in failures],
    }


async def dashboard(db: AsyncDatabase, user_id: ObjectId) -> dict:
    end = utcnow()
    start = end - timedelta(days=13)
    start = start.replace(hour=0, minute=0, second=0, microsecond=0)
    summary = await query_summary(db, {"user_id": user_id})
    chunks = await _agg(db, "documents", [{"$match": {"user_id": user_id}},
                                          {"$group": {"_id": None, "n": {"$sum": {
                                              "$ifNull": ["$chunk_count", 0]}}}}])
    formats = await _agg(db, "documents", [{"$match": {"user_id": user_id}},
                                           {"$group": {"_id": "$file_type",
                                                       "count": {"$sum": 1}}}])
    statuses = await _agg(db, "documents", [{"$match": {"user_id": user_id}},
                                            {"$group": {"_id": "$status", "count": {"$sum": 1}}}])
    return {
        "stats": {
            "documents": await db.documents.count_documents({"user_id": user_id}),
            "knowledge_bases": await db.knowledge_bases.count_documents({"user_id": user_id}),
            "chunks": chunks[0]["n"] if chunks else 0,
            "conversations": await db.conversations.count_documents({"user_id": user_id}),
            "queries": summary["total_queries"],
            "avg_retrieval_ms": summary["avg_retrieval_ms"],
            "avg_similarity": summary["avg_similarity"],
            "tokens_used": summary["tokens"]["total"] if summary["tokens"] else None,
        },
        "query_activity": await daily_series(db, "query_logs", {"user_id": user_id}, start, end),
        "format_distribution": [{"type": r["_id"], "count": r["count"]} for r in formats],
        "status_distribution": {r["_id"]: r["count"] for r in statuses},
    }
