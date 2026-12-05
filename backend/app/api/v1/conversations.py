from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.deps import DB, CurrentUser
from app.core.exceptions import ConflictError, NotFoundError
from app.repositories.owned import get_owned_conversation, get_owned_kb
from app.utils.common import (escape_regex, page_response, paginate_params, safe_filename,
                              serialize, to_object_id, utcnow)

router = APIRouter(tags=["Conversations, Feedback & Bookmarks"])


def _clean(d: dict) -> dict:
    d = serialize(d)
    d.pop("user_id", None)
    return d


async def _owned_message(db, user, msg_id: str) -> dict:
    msg = await db.messages.find_one({"_id": to_object_id(msg_id, "Message"),
                                      "user_id": user["_id"]})
    if not msg:
        raise NotFoundError("Message not found")
    return msg


async def _mark_missing_sources(db, user, messages: list[dict]) -> None:
    """Flag citations whose source document was deleted (snapshot text is kept)."""
    ids = {s.get("document_id") for m in messages for s in (m.get("sources") or [])}
    ids.discard(None)
    from bson import ObjectId

    valid = [ObjectId(i) for i in ids if ObjectId.is_valid(i)]
    existing = {str(d["_id"]) async for d in db.documents.find(
        {"_id": {"$in": valid}, "user_id": user["_id"]}, {"_id": 1})}
    for m in messages:
        for s in m.get("sources") or []:
            s["document_exists"] = s.get("document_id") in existing


# ---------------------------------------------------------------- conversations
class ConversationCreate(BaseModel):
    knowledge_base_id: str
    title: str = Field(default="New chat", max_length=120)


class ConversationUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=120)


@router.get("/conversations")
async def list_conversations(user: CurrentUser, db: DB, q: str = "",
                             knowledge_base_id: str | None = None, page: int = 1,
                             page_size: int = 30):
    flt: dict = {"user_id": user["_id"]}
    if knowledge_base_id:
        flt["knowledge_base_id"] = to_object_id(knowledge_base_id, "Knowledge base")
    if q.strip():
        rx = {"$regex": escape_regex(q), "$options": "i"}
        matching = await db.messages.distinct("conversation_id",
                                              {"user_id": user["_id"], "content": rx})
        flt["$or"] = [{"title": rx}, {"_id": {"$in": matching[:500]}}]
    skip, size = paginate_params(page, page_size)
    total = await db.conversations.count_documents(flt)
    rows = await db.conversations.find(flt).sort("updated_at", -1).skip(skip).limit(
        size).to_list(None)
    kb_names = {k["_id"]: k["name"] async for k in db.knowledge_bases.find(
        {"_id": {"$in": [r.get("knowledge_base_id") for r in rows]}}, {"name": 1})}
    items = []
    for r in rows:
        d = _clean(r)
        d["knowledge_base_name"] = kb_names.get(r.get("knowledge_base_id"))
        items.append(d)
    return page_response(items, total, page, size)


@router.post("/conversations", status_code=status.HTTP_201_CREATED)
async def create_conversation(body: ConversationCreate, user: CurrentUser, db: DB):
    kb = await get_owned_kb(db, user, body.knowledge_base_id)
    now = utcnow()
    doc = {"user_id": user["_id"], "knowledge_base_id": kb["_id"], "title": body.title.strip()
           or "New chat", "model": None, "message_count": 0, "created_at": now, "updated_at": now}
    res = await db.conversations.insert_one(doc)
    doc["_id"] = res.inserted_id
    return _clean(doc)


@router.get("/conversations/{conv_id}")
async def get_conversation(conv_id: str, user: CurrentUser, db: DB):
    conv = await get_owned_conversation(db, user, conv_id)
    msgs = await db.messages.find({"conversation_id": conv["_id"]},
                                  {"trace": 0}).sort("created_at", 1).to_list(None)
    await _mark_missing_sources(db, user, msgs)
    fb = {f["message_id"]: f["rating"] async for f in db.feedback.find(
        {"user_id": user["_id"], "message_id": {"$in": [m["_id"] for m in msgs]}})}
    bm = {b["message_id"]: b["_id"] async for b in db.bookmarks.find(
        {"user_id": user["_id"], "message_id": {"$in": [m["_id"] for m in msgs]}})}
    kb = await db.knowledge_bases.find_one({"_id": conv.get("knowledge_base_id"),
                                            "user_id": user["_id"]}, {"name": 1})
    data = _clean(conv)
    data["knowledge_base_name"] = kb["name"] if kb else None
    data["knowledge_base_exists"] = kb is not None
    data["messages"] = []
    for m in msgs:
        d = _clean(m)
        d["feedback"] = fb.get(m["_id"])
        d["bookmark_id"] = str(bm[m["_id"]]) if m["_id"] in bm else None
        data["messages"].append(d)
    return data


@router.patch("/conversations/{conv_id}")
async def rename_conversation(conv_id: str, body: ConversationUpdate, user: CurrentUser, db: DB):
    conv = await get_owned_conversation(db, user, conv_id)
    updated = await db.conversations.find_one_and_update(
        {"_id": conv["_id"]}, {"$set": {"title": body.title.strip()}},
        return_document=ReturnDocument.AFTER)
    return _clean(updated)


@router.delete("/conversations/{conv_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(conv_id: str, user: CurrentUser, db: DB):
    conv = await get_owned_conversation(db, user, conv_id)
    msg_ids = [m["_id"] async for m in db.messages.find({"conversation_id": conv["_id"]},
                                                        {"_id": 1})]
    await db.messages.delete_many({"conversation_id": conv["_id"]})
    await db.feedback.delete_many({"user_id": user["_id"], "message_id": {"$in": msg_ids}})
    await db.bookmarks.delete_many({"user_id": user["_id"], "message_id": {"$in": msg_ids}})
    await db.conversations.delete_one({"_id": conv["_id"]})


@router.get("/conversations/{conv_id}/export")
async def export_conversation(conv_id: str, user: CurrentUser, db: DB,
                              format: Literal["markdown", "json"] = "markdown"):
    data = await get_conversation(conv_id, user, db)
    base = safe_filename(data["title"]) or "conversation"
    if format == "json":
        for m in data["messages"]:
            m.pop("trace", None)
        body = json.dumps(data, indent=2, ensure_ascii=False)
        return Response(body, media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="{base}.json"'})
    lines = [f"# {data['title']}", "",
             f"*Knowledge base:* {data.get('knowledge_base_name') or 'deleted'}  ",
             f"*Exported:* {utcnow().isoformat()}", ""]
    for m in data["messages"]:
        who = "You" if m["role"] == "user" else f"ContextIQ AI ({m.get('model') or 'system'})"
        lines += [f"## {who}", "", m["content"], ""]
        cited = [s for s in m.get("sources") or [] if s.get("cited")]
        if cited:
            lines.append("**Sources**")
            for s in cited:
                page = f", page {s['page_number']}" if s.get("page_number") else ""
                lines.append(f"- [{s['label']}] {s['file_name']}{page}")
            lines.append("")
    return Response("\n".join(lines), media_type="text/markdown; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{base}.md"'})


# ---------------------------------------------------------------- feedback
class FeedbackBody(BaseModel):
    rating: Literal["up", "down"] | None
    comment: str | None = Field(default=None, max_length=1000)


@router.put("/messages/{msg_id}/feedback")
async def set_feedback(msg_id: str, body: FeedbackBody, user: CurrentUser, db: DB):
    msg = await _owned_message(db, user, msg_id)
    if msg["role"] != "assistant":
        raise NotFoundError("Feedback can only be given on assistant messages")
    if body.rating is None:
        await db.feedback.delete_one({"user_id": user["_id"], "message_id": msg["_id"]})
        return {"rating": None}
    await db.feedback.update_one(
        {"user_id": user["_id"], "message_id": msg["_id"]},
        {"$set": {"rating": body.rating, "comment": body.comment,
                  "conversation_id": msg["conversation_id"],
                  "knowledge_base_id": msg.get("knowledge_base_id"), "model": msg.get("model"),
                  "updated_at": utcnow()},
         "$setOnInsert": {"created_at": utcnow()}}, upsert=True)
    return {"rating": body.rating}


# ---------------------------------------------------------------- bookmarks
class BookmarkCreate(BaseModel):
    message_id: str
    note: str = Field(default="", max_length=2000)


class BookmarkUpdate(BaseModel):
    note: str = Field(default="", max_length=2000)


@router.get("/bookmarks")
async def list_bookmarks(user: CurrentUser, db: DB, q: str = "", page: int = 1,
                         page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if q.strip():
        rx = {"$regex": escape_regex(q), "$options": "i"}
        flt["$or"] = [{"note": rx}, {"content": rx}, {"question": rx}]
    skip, size = paginate_params(page, page_size)
    total = await db.bookmarks.count_documents(flt)
    rows = await db.bookmarks.find(flt).sort("created_at", -1).skip(skip).limit(
        size).to_list(None)
    return page_response([_clean(r) for r in rows], total, page, size)


@router.post("/bookmarks", status_code=status.HTTP_201_CREATED)
async def create_bookmark(body: BookmarkCreate, user: CurrentUser, db: DB):
    msg = await _owned_message(db, user, body.message_id)
    question = await db.messages.find_one(
        {"conversation_id": msg["conversation_id"], "role": "user",
         "created_at": {"$lte": msg["created_at"]}}, sort=[("created_at", -1)])
    conv = await db.conversations.find_one({"_id": msg["conversation_id"]}, {"title": 1})
    doc = {"user_id": user["_id"], "message_id": msg["_id"],
           "conversation_id": msg["conversation_id"],
           "conversation_title": conv["title"] if conv else None,
           "question": question["content"] if question else None, "content": msg["content"],
           "sources": [s for s in msg.get("sources") or [] if s.get("cited")],
           "model": msg.get("model"), "note": body.note, "created_at": utcnow()}
    try:
        res = await db.bookmarks.insert_one(doc)
    except DuplicateKeyError as exc:
        raise ConflictError("This response is already bookmarked") from exc
    doc["_id"] = res.inserted_id
    return _clean(doc)


@router.patch("/bookmarks/{bm_id}")
async def update_bookmark(bm_id: str, body: BookmarkUpdate, user: CurrentUser, db: DB):
    res = await db.bookmarks.find_one_and_update(
        {"_id": to_object_id(bm_id, "Bookmark"), "user_id": user["_id"]},
        {"$set": {"note": body.note}}, return_document=ReturnDocument.AFTER)
    if not res:
        raise NotFoundError("Bookmark not found")
    return _clean(res)


@router.delete("/bookmarks/{bm_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_bookmark(bm_id: str, user: CurrentUser, db: DB):
    res = await db.bookmarks.delete_one({"_id": to_object_id(bm_id, "Bookmark"),
                                         "user_id": user["_id"]})
    if not res.deleted_count:
        raise NotFoundError("Bookmark not found")


# ---------------------------------------------------------------- notifications
@router.get("/notifications")
async def list_notifications(user: CurrentUser, db: DB, unread_only: bool = False,
                             page: int = 1, page_size: int = 20):
    flt: dict = {"user_id": user["_id"]}
    if unread_only:
        flt["read"] = False
    skip, size = paginate_params(page, page_size)
    total = await db.notifications.count_documents(flt)
    rows = await db.notifications.find(flt).sort("created_at", -1).skip(skip).limit(
        size).to_list(None)
    unread = await db.notifications.count_documents({"user_id": user["_id"], "read": False})
    return {**page_response([_clean(r) for r in rows], total, page, size), "unread": unread}


@router.get("/notifications/unread-count")
async def unread_count(user: CurrentUser, db: DB):
    return {"unread": await db.notifications.count_documents({"user_id": user["_id"],
                                                              "read": False})}


@router.post("/notifications/{nid}/read")
async def mark_read(nid: str, user: CurrentUser, db: DB):
    res = await db.notifications.update_one({"_id": to_object_id(nid, "Notification"),
                                             "user_id": user["_id"]}, {"$set": {"read": True}})
    if not res.matched_count:
        raise NotFoundError("Notification not found")
    return {"ok": True}


@router.post("/notifications/read-all")
async def mark_all_read(user: CurrentUser, db: DB):
    res = await db.notifications.update_many({"user_id": user["_id"], "read": False},
                                             {"$set": {"read": True}})
    return {"updated": res.modified_count}


@router.delete("/notifications/{nid}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_notification(nid: str, user: CurrentUser, db: DB):
    res = await db.notifications.delete_one({"_id": to_object_id(nid, "Notification"),
                                             "user_id": user["_id"]})
    if not res.deleted_count:
        raise NotFoundError("Notification not found")
