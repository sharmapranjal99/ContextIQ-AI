"""Database-driven notifications and system activity logging."""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.utils.common import utcnow

logger = logging.getLogger("contextiq.activity")


async def notify(db: AsyncDatabase, user_id: ObjectId, type_: str, title: str, message: str,
                 link: str | None = None, data: dict | None = None) -> None:
    prefs = await db.user_settings.find_one({"user_id": user_id}, {"notifications": 1})
    enabled = (prefs or {}).get("notifications", {})
    category = type_.split("_")[0]  # indexing / evaluation / account
    if enabled.get(category, True) is False:
        return
    await db.notifications.insert_one({
        "user_id": user_id, "type": type_, "title": title, "message": message,
        "link": link, "data": data or {}, "read": False, "created_at": utcnow(),
    })


async def log_event(db: AsyncDatabase, event: str, *, level: str = "info",
                    user_id: ObjectId | str | None = None, details: dict[str, Any] | None = None,
                    category: str = "system") -> None:
    """Persist an activity/system log entry (kept 30 days via TTL index)."""
    try:
        now = utcnow()
        await db.system_logs.insert_one({
            "event": event, "level": level, "category": category,
            "user_id": ObjectId(user_id) if isinstance(user_id, str) else user_id,
            "details": details or {}, "created_at": now,
            "expires_at": now + timedelta(days=30),
        })
    except Exception:  # logging must never break the request
        logger.exception("Failed to write system log")
