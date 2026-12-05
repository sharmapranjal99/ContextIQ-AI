from __future__ import annotations

import csv
import io
from datetime import datetime, time, timedelta, timezone

from fastapi import APIRouter
from fastapi.responses import Response

from app.core.deps import DB, CurrentUser
from app.core.exceptions import ValidationAppError
from app.rag.embeddings import embedding_service
from app.rag.llm import llm_service
from app.rag.vector_store import vector_store
from app.services import analytics_service
from app.utils.common import serialize, to_object_id, utcnow

router = APIRouter(tags=["Dashboard & Analytics"])


def _range(start: str | None, end: str | None) -> tuple[datetime, datetime]:
    try:
        e = datetime.fromisoformat(end).replace(tzinfo=timezone.utc) if end else utcnow()
        s = datetime.fromisoformat(start).replace(tzinfo=timezone.utc) if start else \
            e - timedelta(days=29)
    except ValueError as exc:
        raise ValidationAppError("Dates must be ISO formatted (YYYY-MM-DD)") from exc
    s = datetime.combine(s.date(), time.min, tzinfo=timezone.utc)
    e = datetime.combine(e.date(), time.max, tzinfo=timezone.utc)
    if s > e:
        raise ValidationAppError("Start date must be before end date")
    if (e - s).days > 366:
        raise ValidationAppError("Date range is limited to one year")
    return s, e


@router.get("/dashboard")
async def dashboard(user: CurrentUser, db: DB):
    data = await analytics_service.dashboard(db, user["_id"])
    uid = user["_id"]
    convs = await db.conversations.find({"user_id": uid}).sort("updated_at", -1).limit(
        5).to_list(None)
    docs = await db.documents.find({"user_id": uid}, {"text_preview": 0, "file_id": 0}).sort(
        "created_at", -1).limit(5).to_list(None)
    kbs = await db.knowledge_bases.find({"user_id": uid}).sort("updated_at", -1).limit(
        5).to_list(None)
    from app.services.kb_service import kb_payload, kb_stats

    stats = await kb_stats(db, uid, [k["_id"] for k in kbs])
    activity = await db.notifications.find({"user_id": uid}).sort("created_at", -1).limit(
        6).to_list(None)

    def clean(rows):
        out = []
        for r in rows:
            d = serialize(r)
            d.pop("user_id", None)
            out.append(d)
        return out

    data.update({
        "recent_conversations": clean(convs),
        "recent_documents": clean(docs),
        "knowledge_bases": [kb_payload(k, stats.get(str(k["_id"]))) for k in kbs],
        "recent_activity": clean(activity),
        "system": {"groq_configured": llm_service.configured,
                   "embedding_model": embedding_service.short_name,
                   "embedding_model_loaded": embedding_service.is_loaded,
                   "vector_store": "ChromaDB (local persistent)",
                   "vector_store_ok": vector_store.heartbeat()},
    })
    return data


@router.get("/analytics")
async def analytics(user: CurrentUser, db: DB, start: str | None = None, end: str | None = None,
                    knowledge_base_id: str | None = None, model: str | None = None):
    s, e = _range(start, end)
    kb = to_object_id(knowledge_base_id, "Knowledge base") if knowledge_base_id else None
    return await analytics_service.analytics(db, user["_id"], s, e, kb, model or None)


@router.get("/analytics/export")
async def export_analytics(user: CurrentUser, db: DB, start: str | None = None,
                           end: str | None = None, knowledge_base_id: str | None = None,
                           model: str | None = None):
    s, e = _range(start, end)
    flt: dict = {"user_id": user["_id"], "created_at": {"$gte": s, "$lte": e}}
    if knowledge_base_id:
        flt["knowledge_base_id"] = to_object_id(knowledge_base_id, "Knowledge base")
    if model:
        flt["model"] = model
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["timestamp", "source", "status", "question", "mode", "top_k", "threshold",
                "rerank", "model", "retrieved_count", "avg_similarity", "top_similarity",
                "retrieval_ms", "generation_ms", "total_ms", "prompt_tokens",
                "completion_tokens", "error_code"])
    async for r in db.query_logs.find(flt, {"trace": 0}).sort("created_at", 1):
        u = r.get("usage") or {}
        w.writerow([r["created_at"].isoformat(), r.get("source"), r.get("status"),
                    (r.get("question") or "").replace("\n", " "), r.get("mode"), r.get("top_k"),
                    r.get("threshold"), r.get("rerank"), r.get("model"),
                    r.get("retrieved_count"), r.get("avg_similarity"), r.get("top_similarity"),
                    r.get("retrieval_ms"), r.get("generation_ms"), r.get("total_ms"),
                    u.get("prompt_tokens"), u.get("completion_tokens"), r.get("error_code")])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition":
                             'attachment; filename="contextiq-analytics.csv"'})
