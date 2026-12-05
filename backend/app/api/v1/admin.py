"""Admin area. Admins see aggregate metadata only — never users' document contents,
chunks or conversation messages."""
from __future__ import annotations

import platform
import shutil
import time
from datetime import timedelta

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.config import settings
from app.core.deps import DB, AdminUser
from app.core.exceptions import NotFoundError, ValidationAppError
from app.database.mongo import mongo
from app.rag.embeddings import embedding_service
from app.rag.llm import llm_service
from app.rag.reranking import reranking_service
from app.rag.vector_store import vector_store
from app.services.auth_service import revoke_all_sessions
from app.services.indexing_worker import worker
from app.services.notifications import log_event
from app.utils.common import (escape_regex, page_response, paginate_params, serialize,
                              to_object_id, utcnow)

router = APIRouter(prefix="/admin", tags=["Admin"])
_STARTED = time.time()


@router.get("/stats")
async def admin_stats(admin: AdminUser, db: DB):
    now = utcnow()
    week = now - timedelta(days=7)
    chunks = [r async for r in await db.documents.aggregate(
        [{"$group": {"_id": None, "n": {"$sum": {"$ifNull": ["$chunk_count", 0]}}}}])]
    active_ids = await db.query_logs.distinct("user_id", {"created_at": {"$gte": week}})
    login_ids = await db.users.distinct("_id", {"last_login_at": {"$gte": week}})
    api_errors = [r async for r in await db.system_logs.aggregate([
        {"$match": {"category": "api", "created_at": {"$gte": now - timedelta(days=30)}}},
        {"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at"}},
                    "count": {"$sum": 1}}}, {"$sort": {"_id": 1}}])]
    llm_errors = [r async for r in await db.query_logs.aggregate([
        {"$match": {"status": "failed", "created_at": {"$gte": now - timedelta(days=30)}}},
        {"$group": {"_id": "$error_code", "count": {"$sum": 1}}}])]
    return {
        "users": {"total": await db.users.count_documents({}),
                  "active_7d": len(set(map(str, active_ids)) | set(map(str, login_ids))),
                  "disabled": await db.users.count_documents({"is_active": False}),
                  "admins": await db.users.count_documents({"role": "admin"})},
        "documents": await db.documents.count_documents({}),
        "knowledge_bases": await db.knowledge_bases.count_documents({}),
        "chunks": chunks[0]["n"] if chunks else 0,
        "queries": await db.query_logs.count_documents({}),
        "failed_jobs": await db.indexing_jobs.count_documents({"status": "failed"}),
        "api_errors_by_day": [{"date": r["_id"], "count": r["count"]} for r in api_errors],
        "query_failures": [{"code": r["_id"] or "unknown", "count": r["count"]}
                           for r in llm_errors],
    }


@router.get("/users")
async def list_users(admin: AdminUser, db: DB, q: str = "", page: int = 1, page_size: int = 20,
                     role: str | None = None, active: bool | None = None):
    flt: dict = {}
    if q.strip():
        rx = {"$regex": escape_regex(q), "$options": "i"}
        flt["$or"] = [{"email": rx}, {"full_name": rx}]
    if role:
        flt["role"] = role
    if active is not None:
        flt["is_active"] = active
    skip, size = paginate_params(page, page_size)
    total = await db.users.count_documents(flt)
    users = await db.users.find(flt, {"password_hash": 0, "avatar_file_id": 0}).sort(
        "created_at", -1).skip(skip).limit(size).to_list(None)
    ids = [u["_id"] for u in users]
    doc_counts = {r["_id"]: r["n"] async for r in await db.documents.aggregate(
        [{"$match": {"user_id": {"$in": ids}}}, {"$group": {"_id": "$user_id", "n": {"$sum": 1}}}])}
    q_counts = {r["_id"]: r["n"] async for r in await db.query_logs.aggregate(
        [{"$match": {"user_id": {"$in": ids}}}, {"$group": {"_id": "$user_id", "n": {"$sum": 1}}}])}
    items = []
    for u in users:
        d = serialize(u)
        d.pop("token_version", None)
        d["document_count"] = doc_counts.get(u["_id"], 0)
        d["query_count"] = q_counts.get(u["_id"], 0)
        items.append(d)
    return page_response(items, total, page, size)


class UserAdminUpdate(BaseModel):
    is_active: bool | None = None
    role: str | None = Field(default=None, pattern="^(user|admin)$")
    confirm_email: str = Field(description="Type the target user's email to confirm")


@router.patch("/users/{user_id}")
async def update_user(user_id: str, body: UserAdminUpdate, admin: AdminUser, db: DB):
    target = await db.users.find_one({"_id": to_object_id(user_id, "User")})
    if not target:
        raise NotFoundError("User not found")
    if body.confirm_email.strip().lower() != target["email"]:
        raise ValidationAppError("Confirmation email does not match the target account")
    if target["_id"] == admin["_id"]:
        raise ValidationAppError("You cannot change your own role or status")
    updates: dict = {}
    if body.is_active is not None:
        updates["is_active"] = body.is_active
    if body.role is not None:
        updates["role"] = body.role
    if not updates:
        raise ValidationAppError("Nothing to update")
    updates["updated_at"] = utcnow()
    await db.users.update_one({"_id": target["_id"]}, {"$set": updates})
    if updates.get("is_active") is False or "role" in updates:
        await revoke_all_sessions(db, target["_id"])
    await log_event(db, "admin.user_updated", category="admin", user_id=admin["_id"],
                    details={"target_user_id": str(target["_id"]),
                             "changes": {k: v for k, v in updates.items() if k != "updated_at"}})
    return {"id": str(target["_id"]), **{k: v for k, v in updates.items()
                                          if k != "updated_at"}}


@router.get("/health")
async def system_health(admin: AdminUser, db: DB):
    t = time.perf_counter()
    try:
        await mongo.client.admin.command("ping")
        mongo_ok, mongo_ms = True, (time.perf_counter() - t) * 1000
    except Exception:
        mongo_ok, mongo_ms = False, None
    db_stats = await db.command("dbStats")
    disk = shutil.disk_usage(settings.CHROMA_PERSIST_DIRECTORY
                             if not settings.CHROMA_SERVER_HOST else ".")
    try:
        import psutil  # optional

        mem = psutil.virtual_memory()
        memory = {"total_mb": mem.total // 2**20, "available_mb": mem.available // 2**20,
                  "percent": mem.percent}
    except Exception:
        memory = None
    models = await llm_service.list_models()
    return {
        "status": "ok" if mongo_ok and vector_store.heartbeat() else "degraded",
        "uptime_seconds": int(time.time() - _STARTED),
        "environment": settings.APP_ENV,
        "python": platform.python_version(),
        "mongodb": {"ok": mongo_ok, "latency_ms": round(mongo_ms, 2) if mongo_ms else None,
                    "database": db.name, "data_size_mb": round(db_stats["dataSize"] / 2**20, 2),
                    "storage_size_mb": round(db_stats["storageSize"] / 2**20, 2),
                    "collections": db_stats["collections"]},
        "vector_store": {"ok": vector_store.heartbeat(),
                         "mode": "http" if settings.CHROMA_SERVER_HOST else "persistent",
                         "vectors": vector_store.count()},
        "embedding_model": {"name": embedding_service.model_name,
                            "loaded": embedding_service.is_loaded,
                            "load_seconds": embedding_service.load_seconds},
        "reranker": {"name": reranking_service.model_name, "loaded": reranking_service.is_loaded},
        "groq": {"configured": llm_service.configured, "models": models},
        "smtp_configured": settings.smtp_configured,
        "indexing_queue": {"queued_in_memory": worker.queue.qsize(),
                           "workers": settings.MAX_CONCURRENT_INDEXING_JOBS,
                           "running": await db.indexing_jobs.count_documents(
                               {"status": "running"}),
                           "queued": await db.indexing_jobs.count_documents(
                               {"status": "queued"})},
        "disk": {"free_gb": round(disk.free / 2**30, 2), "total_gb": round(disk.total / 2**30, 2)},
        "memory": memory,
    }


@router.get("/logs")
async def system_logs(admin: AdminUser, db: DB, level: str | None = None,
                      category: str | None = None, page: int = 1, page_size: int = 30):
    flt: dict = {}
    if level:
        flt["level"] = level
    if category:
        flt["category"] = category
    skip, size = paginate_params(page, page_size)
    total = await db.system_logs.count_documents(flt)
    rows = await db.system_logs.find(flt, {"expires_at": 0}).sort("created_at", -1).skip(
        skip).limit(size).to_list(None)
    return page_response([serialize(r) for r in rows], total, page, size)


@router.get("/failed-jobs")
async def failed_jobs(admin: AdminUser, db: DB, page: int = 1, page_size: int = 20):
    skip, size = paginate_params(page, page_size)
    flt = {"status": "failed"}
    total = await db.indexing_jobs.count_documents(flt)
    jobs = await db.indexing_jobs.find(flt).sort("created_at", -1).skip(skip).limit(
        size).to_list(None)
    emails = {u["_id"]: u["email"] async for u in db.users.find(
        {"_id": {"$in": [j["user_id"] for j in jobs]}}, {"email": 1})}
    items = []
    for j in jobs:
        d = serialize(j)
        d["user_email"] = emails.get(j["user_id"])
        items.append(d)  # metadata + failure reason only; no document contents
    return page_response(items, total, page, size)
