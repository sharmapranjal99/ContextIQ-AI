"""Lightweight in-memory sliding-window rate limiter (no Redis needed).

Suitable for a single-process monolith. Limits reset if the process restarts.
"""
from __future__ import annotations

import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import Request

from app.core.exceptions import RateLimitedError


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, limit: int, window_seconds: float = 60.0) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window_seconds:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])) + 1)
                raise RateLimitedError(
                    "Too many requests. Please slow down and try again shortly.",
                    details={"retry_after_seconds": retry_after},
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = SlidingWindowLimiter()


def client_ip(request: Request) -> str:
    """Client IP for rate limiting.

    Behind N trusted reverse proxies, each proxy appends the address it received the
    request from to X-Forwarded-For, so the real client is the N-th entry from the right.
    Entries further left are client-controlled and are ignored (no spoofing past proxies).
    """
    from app.config import settings

    hops = settings.TRUSTED_PROXY_HOPS
    if hops > 0:
        chain = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(chain) >= hops:
            return chain[-hops]
        if chain:
            return chain[0]
    return request.client.host if request.client else "unknown"


def auth_rate_limit(scope: str, per_minute: int | None = None):
    """Dependency factory limiting auth endpoints per client IP."""
    from app.config import settings

    async def _dep(request: Request) -> None:
        limit = per_minute or settings.AUTH_RATE_LIMIT_PER_MINUTE
        limiter.check(f"auth:{scope}:{client_ip(request)}", limit)

    return _dep
