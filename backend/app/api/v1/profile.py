"""Profile, account management, user settings and data export."""
from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, File, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.config import settings
from app.core.deps import DB, CurrentUser
from app.core.exceptions import NotFoundError, ValidationAppError
from app.core.security import verify_password
from app.database.mongo import mongo
from app.schemas.auth import ChangePasswordRequest, DeleteAccountRequest, user_out
from app.services import auth_service
from app.services.notifications import log_event
from app.services.purge import delete_user_data
from app.utils.common import serialize, utcnow

router = APIRouter(tags=["Profile & Settings"])

AVATAR_TYPES = {"image/png": b"\x89PNG", "image/jpeg": b"\xff\xd8\xff", "image/webp": b"RIFF"}


class ProfileUpdate(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)


@router.get("/profile")
async def get_profile(user: CurrentUser, db: DB):
    uid = user["_id"]
    stats = {
        "knowledge_bases": await db.knowledge_bases.count_documents({"user_id": uid}),
        "documents": await db.documents.count_documents({"user_id": uid}),
        "conversations": await db.conversations.count_documents({"user_id": uid}),
        "queries": await db.query_logs.count_documents({"user_id": uid}),
        "bookmarks": await db.bookmarks.count_documents({"user_id": uid}),
    }
    return {"user": user_out(user).model_dump(), "stats": stats}


@router.patch("/profile")
async def update_profile(body: ProfileUpdate, user: CurrentUser, db: DB):
    name = " ".join(body.full_name.split())
    await db.users.update_one({"_id": user["_id"]},
                              {"$set": {"full_name": name, "updated_at": utcnow()}})
    user["full_name"] = name
    return user_out(user)


@router.post("/profile/avatar")
async def upload_avatar(user: CurrentUser, db: DB, file: UploadFile = File(...)):
    data = await file.read(1024 * 1024 + 1)
    if len(data) > 1024 * 1024:
        raise ValidationAppError("Avatar must be 1 MB or smaller")
    ctype = next((t for t, magic in AVATAR_TYPES.items() if data.startswith(magic)), None)
    if not ctype or (ctype == "image/webp" and data[8:12] != b"WEBP"):
        raise ValidationAppError("Avatar must be a PNG, JPEG or WebP image")
    fid = await mongo.avatars.upload_from_stream(f"avatar-{user['_id']}", data,
                                                 metadata={"content_type": ctype})
    if user.get("avatar_file_id"):
        try:
            await mongo.avatars.delete(user["avatar_file_id"])
        except Exception:
            pass
    await db.users.update_one({"_id": user["_id"]}, {"$set": {"avatar_file_id": fid}})
    user["avatar_file_id"] = fid
    return user_out(user)


@router.get("/profile/avatar")
async def get_avatar(user: CurrentUser):
    if not user.get("avatar_file_id"):
        raise NotFoundError("No avatar")
    stream = await mongo.avatars.open_download_stream(user["avatar_file_id"])
    ctype = (stream.metadata or {}).get("content_type", "image/png")
    data = await stream.read()
    return Response(data, media_type=ctype, headers={"Cache-Control": "private, max-age=300"})


@router.delete("/profile/avatar", status_code=status.HTTP_204_NO_CONTENT)
async def delete_avatar(user: CurrentUser, db: DB):
    if user.get("avatar_file_id"):
        try:
            await mongo.avatars.delete(user["avatar_file_id"])
        except Exception:
            pass
        await db.users.update_one({"_id": user["_id"]}, {"$unset": {"avatar_file_id": ""}})


@router.post("/profile/change-password")
async def change_password(body: ChangePasswordRequest, user: CurrentUser, db: DB):
    await auth_service.change_password(db, user, body.current_password, body.new_password)
    return {"message": "Password changed. Please sign in again."}


@router.delete("/profile", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(body: DeleteAccountRequest, user: CurrentUser, db: DB,
                         response: Response):
    if not verify_password(body.password, user["password_hash"]):
        raise ValidationAppError("Password is incorrect", code="wrong_password")
    if user.get("role") == "admin" and await db.users.count_documents(
            {"role": "admin", "is_active": True}) <= 1:
        raise ValidationAppError("You are the only administrator. Promote another admin "
                                 "before deleting this account.")
    await log_event(db, "user.deleted_account", user_id=user["_id"], category="auth")
    await delete_user_data(db, user)
    response.delete_cookie("ciq_refresh", path=f"{settings.API_PREFIX}/auth")


@router.get("/profile/export")
async def export_data(user: CurrentUser, db: DB):
    """Download all personal data as JSON (excluding secrets and binary files)."""
    uid = user["_id"]

    async def rows(coll, flt, proj=None):
        return [serialize(r) async for r in db[coll].find(flt, proj)]

    payload = {
        "exported_at": utcnow().isoformat(),
        "profile": user_out(user).model_dump(),
        "settings": await rows("user_settings", {"user_id": uid}, {"_id": 0, "user_id": 0}),
        "knowledge_bases": await rows("knowledge_bases", {"user_id": uid}, {"user_id": 0}),
        "documents": await rows("documents", {"user_id": uid},
                                {"user_id": 0, "text_preview": 0, "file_id": 0}),
        "conversations": await rows("conversations", {"user_id": uid}, {"user_id": 0}),
        "messages": await rows("messages", {"user_id": uid}, {"user_id": 0, "trace": 0}),
        "bookmarks": await rows("bookmarks", {"user_id": uid}, {"user_id": 0}),
        "evaluation_datasets": await rows("evaluation_datasets", {"user_id": uid},
                                          {"user_id": 0}),
    }
    body = json.dumps(payload, indent=2, ensure_ascii=False)
    return StreamingResponse(iter([body]), media_type="application/json", headers={
        "Content-Disposition": 'attachment; filename="contextiq-data-export.json"'})


# ---------------------------------------------------------------- settings
class NotificationPrefs(BaseModel):
    indexing: bool = True
    evaluation: bool = True
    account: bool = True


class ChatPrefs(BaseModel):
    show_sources_panel: bool = True
    rewrite_follow_ups: bool = True
    send_with_enter: bool = True


class PrivacyPrefs(BaseModel):
    store_query_text_in_analytics: bool = True


class UserSettings(BaseModel):
    theme: Literal["dark", "light", "system"] = "dark"
    default_model: str | None = None
    default_retrieval_mode: Literal["semantic", "keyword", "hybrid"] = "hybrid"
    default_top_k: int = Field(default=settings.DEFAULT_TOP_K, ge=1, le=20)
    default_threshold: float = Field(default=settings.DEFAULT_SIMILARITY_THRESHOLD, ge=-1, le=1)
    default_temperature: float = Field(default=0.2, ge=0, le=1.5)
    default_knowledge_base_id: str | None = None
    chat: ChatPrefs = ChatPrefs()
    notifications: NotificationPrefs = NotificationPrefs()
    privacy: PrivacyPrefs = PrivacyPrefs()


@router.get("/settings")
async def get_settings(user: CurrentUser, db: DB):
    doc = await db.user_settings.find_one({"user_id": user["_id"]}, {"_id": 0, "user_id": 0})
    return UserSettings(**(doc or {})).model_dump()


@router.put("/settings")
async def put_settings(body: UserSettings, user: CurrentUser, db: DB):
    if body.default_model and body.default_model not in settings.model_allowlist:
        raise ValidationAppError("Model is not in the configured free-model allowlist")
    data = body.model_dump()
    await db.user_settings.update_one({"user_id": user["_id"]},
                                      {"$set": {**data, "updated_at": utcnow()}}, upsert=True)
    return data
