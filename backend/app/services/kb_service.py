"""Knowledge base statistics helpers (computed from real data via aggregation)."""
from __future__ import annotations

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.utils.common import serialize


async def kb_stats(db: AsyncDatabase, user_id: ObjectId,
                   kb_ids: list[ObjectId] | None = None) -> dict[str, dict]:
    match: dict = {"user_id": user_id}
    if kb_ids is not None:
        match["knowledge_base_id"] = {"$in": kb_ids}
    pipeline = [
        {"$match": match},
        {"$group": {
            "_id": "$knowledge_base_id",
            "document_count": {"$sum": 1},
            "indexed_count": {"$sum": {"$cond": [{"$eq": ["$status", "indexed"]}, 1, 0]}},
            "failed_count": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
            "processing_count": {"$sum": {"$cond": [
                {"$in": ["$status", ["uploaded", "processing", "chunking", "embedding"]]},
                1, 0]}},
            "chunk_count": {"$sum": {"$ifNull": ["$chunk_count", 0]}},
            "total_size": {"$sum": "$file_size"},
            "last_upload_at": {"$max": "$created_at"},
        }},
    ]
    out: dict[str, dict] = {}
    async for row in await db.documents.aggregate(pipeline):
        out[str(row.pop("_id"))] = row
    return out


def indexing_status(stats: dict | None) -> str:
    if not stats or stats.get("document_count", 0) == 0:
        return "empty"
    if stats.get("processing_count"):
        return "indexing"
    if stats.get("failed_count"):
        return "attention"
    return "indexed"


def kb_payload(kb: dict, stats: dict | None) -> dict:
    s = stats or {}
    data = serialize(kb)
    data.pop("user_id", None)
    data.update({
        "document_count": s.get("document_count", 0),
        "indexed_count": s.get("indexed_count", 0),
        "failed_count": s.get("failed_count", 0),
        "processing_count": s.get("processing_count", 0),
        "chunk_count": s.get("chunk_count", 0),
        "total_size": s.get("total_size", 0),
        "last_upload_at": serialize(s.get("last_upload_at")),
        "indexing_status": indexing_status(s),
    })
    return data
