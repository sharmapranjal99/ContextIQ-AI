"""Shared helpers: ObjectId parsing, serialization, time, files, pagination."""
from __future__ import annotations

import hashlib
import math
import re
import unicodedata
from datetime import date, datetime, timezone
from typing import Any

from bson import ObjectId
from bson.errors import InvalidId

from app.core.exceptions import NotFoundError


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def to_object_id(value: str | ObjectId, what: str = "Resource") -> ObjectId:
    """Parse an id; invalid ids are reported as 404 so ids cannot be probed."""
    if isinstance(value, ObjectId):
        return value
    try:
        return ObjectId(value)
    except (InvalidId, TypeError) as exc:
        raise NotFoundError(f"{what} not found") from exc


def serialize(value: Any) -> Any:
    """Recursively convert Mongo documents to JSON-friendly values (_id -> id)."""
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return None
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if k == "_id":
                out["id"] = serialize(v)
            else:
                out[k] = serialize(v)
        return out
    if isinstance(value, (list, tuple)):
        return [serialize(v) for v in value]
    return value


_SAFE_NAME = re.compile(r"[^A-Za-z0-9._ ()\-]+")


def safe_filename(name: str, max_len: int = 150) -> str:
    """Strip paths/control chars so stored names are safe to display and download."""
    name = unicodedata.normalize("NFKC", name or "").replace("\\", "/").split("/")[-1]
    name = _SAFE_NAME.sub("_", name).strip(" .")
    if not name:
        name = "document"
    if len(name) > max_len:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: max_len - len(ext) - 1] + "." + ext) if dot else name[:max_len]
    return name


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def escape_regex(text: str) -> str:
    return re.escape(text.strip())[:200]


def paginate_params(page: int, page_size: int) -> tuple[int, int]:
    page = max(1, page)
    page_size = min(max(1, page_size), 100)
    return (page - 1) * page_size, page_size


def page_response(items: list, total: int, page: int, page_size: int) -> dict:
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": max(1, math.ceil(total / page_size)) if page_size else 1,
    }


def estimate_tokens(text: str) -> int:
    """Rough token estimate (~4 chars/token for English). Always labelled as an estimate."""
    return max(1, math.ceil(len(text) / 4)) if text else 0
