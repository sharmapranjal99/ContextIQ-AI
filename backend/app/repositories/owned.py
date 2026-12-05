"""Ownership-scoped lookups.

Every user-facing read of a top-level resource goes through these helpers, which filter
by both id *and* owner. A resource owned by someone else is indistinguishable from a
missing one (404), so ids cannot be probed across users.
"""
from __future__ import annotations

from pymongo.asynchronous.database import AsyncDatabase

from app.core.exceptions import NotFoundError
from app.utils.common import to_object_id


async def _owned(db: AsyncDatabase, collection: str, user: dict, resource_id: str,
                 what: str, projection: dict | None = None) -> dict:
    doc = await db[collection].find_one(
        {"_id": to_object_id(resource_id, what), "user_id": user["_id"]}, projection)
    if not doc:
        raise NotFoundError(f"{what} not found")
    return doc


async def get_owned_kb(db: AsyncDatabase, user: dict, kb_id: str) -> dict:
    return await _owned(db, "knowledge_bases", user, kb_id, "Knowledge base")


async def get_owned_document(db: AsyncDatabase, user: dict, doc_id: str) -> dict:
    return await _owned(db, "documents", user, doc_id, "Document")


async def get_owned_conversation(db: AsyncDatabase, user: dict, conv_id: str) -> dict:
    return await _owned(db, "conversations", user, conv_id, "Conversation")
