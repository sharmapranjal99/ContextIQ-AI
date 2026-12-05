"""Production configuration and deployment hardening."""
import pytest
from pydantic import ValidationError
from starlette.requests import Request

from app.config import Settings, settings
from app.core.rate_limit import client_ip
from tests.conftest import API

PROD = dict(
    APP_ENV="production", JWT_SECRET_KEY="x" * 64, COOKIE_SECURE=True, COOKIE_SAMESITE="lax",
    FRONTEND_URL="https://contextiq-ai.vercel.app", CORS_ORIGINS="https://contextiq-ai.vercel.app",
    TRUSTED_PROXY_HOPS=2, MODEL_CACHE_DIR=".model-cache", ONNX_THREADS=1,
)


def make(**overrides):
    return Settings(_env_file=None, **{**PROD, **overrides})


def test_render_production_settings_are_valid():
    s = make()
    assert s.is_production and not s.api_docs_enabled
    assert s.MODEL_CACHE_DIR.endswith(".model-cache")  # resolved inside the backend folder


@pytest.mark.parametrize("bad", [
    {"JWT_SECRET_KEY": "dev-only-insecure-secret-change-me-please-0123456789"},
    {"JWT_SECRET_KEY": "short"},
    {"COOKIE_SECURE": False},
    {"CORS_ORIGINS": "*"},
    {"CORS_ORIGINS": "http://contextiq-ai.vercel.app"},
    {"FRONTEND_URL": "http://localhost:5173"},
])
def test_insecure_production_settings_are_refused(bad):
    with pytest.raises(ValidationError):
        make(**bad)


def test_api_docs_can_be_enabled_explicitly():
    assert make(ENABLE_API_DOCS=True).api_docs_enabled


def _request(xff: str | None, peer: str = "10.0.0.9") -> Request:
    headers = [(b"x-forwarded-for", xff.encode())] if xff is not None else []
    return Request({"type": "http", "headers": headers, "client": (peer, 1234)})


def test_client_ip_behind_trusted_proxies(monkeypatch):
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 0)
    assert client_ip(_request("1.1.1.1")) == "10.0.0.9"  # no proxies trusted: socket peer
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 2)
    # client -> Vercel (sets XFF=client) -> Render LB (appends Vercel's address)
    assert client_ip(_request("203.0.113.7, 76.76.21.1")) == "203.0.113.7"
    # a client-supplied fake entry on the left is ignored
    assert client_ip(_request("6.6.6.6, 203.0.113.7, 76.76.21.1")) == "203.0.113.7"
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 1)
    assert client_ip(_request("6.6.6.6, 198.51.100.4")) == "198.51.100.4"


async def test_api_responses_are_never_cacheable(client, user):
    r = await client.get(f"{API}/auth/me", headers=user["headers"])
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["x-content-type-options"] == "nosniff"
    h = await client.get(f"{API}/health")
    assert h.headers["cache-control"] == "no-store"


async def test_new_production_database_starts_empty(db):
    """Startup creates collections/indexes only — no seeded users, documents or analytics."""
    from app.database.mongo import COLLECTIONS, ensure_schema

    await ensure_schema(db)
    names = set(await db.list_collection_names())
    assert set(COLLECTIONS) <= names
    for coll in ("knowledge_bases", "documents", "query_logs", "conversations", "notifications"):
        assert await db[coll].count_documents({"user_id": {"$exists": False}}) == 0
