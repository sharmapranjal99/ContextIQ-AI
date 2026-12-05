"""Request id, timing, security headers and API error accounting.

Implemented as a pure ASGI middleware (not BaseHTTPMiddleware) so that streaming
responses (SSE) and client-disconnect signals pass through untouched.
"""
from __future__ import annotations

import logging
import time
import uuid

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import settings
from app.database.mongo import mongo
from app.services.notifications import log_event

logger = logging.getLogger("contextiq.http")

SECURITY_HEADERS = {
    b"x-content-type-options": b"nosniff",
    b"x-frame-options": b"DENY",
    b"referrer-policy": b"strict-origin-when-cross-origin",
    b"permissions-policy": b"camera=(), microphone=(), geolocation=()",
}


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        request_id = (headers.get(b"x-request-id") or uuid.uuid4().hex[:16].encode())[:64]
        scope.setdefault("state", {})["request_id"] = request_id.decode(errors="ignore")
        start = time.perf_counter()
        status_holder = {"status": 500}

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                status_holder["status"] = message["status"]
                elapsed = (time.perf_counter() - start) * 1000
                raw = list(message.get("headers") or [])
                present = {k.lower() for k, _ in raw}
                raw.append((b"x-request-id", request_id))
                raw.append((b"x-response-time-ms", f"{elapsed:.1f}".encode()))
                for k, v in SECURITY_HEADERS.items():
                    if k not in present:
                        raw.append((k, v))
                # Private API data must never be stored by browsers, CDNs or proxies.
                if b"cache-control" not in present and scope.get("path", "").startswith("/api/"):
                    raw.append((b"cache-control", b"no-store"))
                if settings.is_production and b"strict-transport-security" not in present:
                    raw.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
                message["headers"] = raw
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            status = status_holder["status"]
            if status >= 500 and mongo.db is not None:
                await log_event(mongo.db, "api.error", level="error", category="api",
                                user_id=scope.get("state", {}).get("user_id"),
                                details={"path": scope.get("path"), "method": scope.get("method"),
                                         "status": status,
                                         "request_id": request_id.decode(errors="ignore")})
            logger.debug("%s %s -> %s (%.1f ms)", scope.get("method"), scope.get("path"), status,
                         (time.perf_counter() - start) * 1000)
