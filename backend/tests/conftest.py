"""Shared fixtures. Tests use an isolated MongoDB database and a temporary Chroma dir.

Groq is NEVER called: a fake client is injected so no free-tier quota is consumed.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import tempfile
import uuid
from types import SimpleNamespace

# --- configure the environment BEFORE the app is imported ---
_CHROMA_DIR = tempfile.mkdtemp(prefix="ciq-test-chroma-")
os.environ.update({
    "APP_ENV": "test",
    "MONGODB_DATABASE": "contextiq_ai_test",
    "CHROMA_PERSIST_DIRECTORY": _CHROMA_DIR,
    "CHROMA_SERVER_HOST": "",
    "GROQ_API_KEY": "",
    "SMTP_HOST": "",
    "LOG_LEVEL": "WARNING",
    "JWT_SECRET_KEY": "test-secret-key-that-is-long-enough-0123456789",
})

import httpx  # noqa: E402
import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402

from app.config import settings  # noqa: E402
from app.core.rate_limit import limiter  # noqa: E402
from app.database import mongo as mongo_db  # noqa: E402
from app.main import create_app  # noqa: E402
from app.rag.llm import llm_service  # noqa: E402
from app.rag.pipeline import response_cache  # noqa: E402
from app.services.indexing_worker import worker  # noqa: E402

assert settings.MONGODB_DATABASE == "contextiq_ai_test", "tests must never use the real DB"

API = "/api/v1"
PASSWORD = "Passw0rd!test"


@pytest_asyncio.fixture(scope="session")
async def app():
    db = await mongo_db.connect()
    await db.client.drop_database("contextiq_ai_test")
    db = await mongo_db.connect()
    await worker.start()
    application = create_app()
    yield application
    await worker.stop()
    await db.client.drop_database("contextiq_ai_test")
    await mongo_db.close()
    shutil.rmtree(_CHROMA_DIR, ignore_errors=True)


@pytest_asyncio.fixture
async def client(app):
    limiter.reset()
    response_cache.clear()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest_asyncio.fixture
async def db(app):
    return mongo_db.get_db()


async def register(client: httpx.AsyncClient, name: str = "Test User") -> dict:
    email = f"user-{uuid.uuid4().hex[:10]}@example.com"
    r = await client.post(f"{API}/auth/register", json={
        "full_name": name, "email": email, "password": PASSWORD, "confirm_password": PASSWORD})
    assert r.status_code == 201, r.text
    data = r.json()
    return {"email": email, "token": data["access_token"], "csrf": data["csrf_token"],
            "id": data["user"]["id"],
            "headers": {"Authorization": f"Bearer {data['access_token']}"}}


@pytest_asyncio.fixture
async def user(client):
    return await register(client)


async def create_kb(client, user, name: str | None = None) -> dict:
    r = await client.post(f"{API}/knowledge-bases", headers=user["headers"],
                          json={"name": name or f"KB {uuid.uuid4().hex[:6]}"})
    assert r.status_code == 201, r.text
    return r.json()


async def upload(client, user, kb_id: str, files: list[tuple[str, bytes, str]]) -> dict:
    r = await client.post(f"{API}/documents/upload", headers=user["headers"],
                          data={"knowledge_base_id": kb_id},
                          files=[("files", f) for f in files])
    assert r.status_code == 201, r.text
    return r.json()


async def wait_indexed(client, user, doc_id: str, timeout: float = 120) -> dict:
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while loop.time() < end:
        r = await client.get(f"{API}/documents/{doc_id}", headers=user["headers"])
        d = r.json()
        if d["status"] in ("indexed", "failed"):
            return d
        await asyncio.sleep(0.3)
    raise AssertionError("indexing timed out")


SAMPLE_TEXT = (
    "Normalization organizes data in a relational database to reduce redundancy. "
    "First normal form requires atomic values. Second normal form removes partial "
    "dependencies. Third normal form removes transitive dependencies between non-key "
    "attributes.\n\n"
    "A B-tree index keeps keys sorted and supports logarithmic search. Hash indexes only "
    "support equality lookups.\n\n"
    "ACID stands for atomicity, consistency, isolation and durability. Serializable is the "
    "strictest isolation level.\n"
)


@pytest_asyncio.fixture
async def indexed_kb(client, user):
    kb = await create_kb(client, user)
    res = await upload(client, user, kb["id"], [("dbms.txt", SAMPLE_TEXT.encode(), "text/plain")])
    doc_id = res["results"][0]["document_id"]
    doc = await wait_indexed(client, user, doc_id)
    assert doc["status"] == "indexed", doc.get("failure_reason")
    return {"kb": kb, "doc": doc}


# ------------------------------------------------------------------ fake Groq client
def completion(text: str, model: str = "fake-model", usage=(50, 20)):
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=text), finish_reason="stop")],
        usage=SimpleNamespace(prompt_tokens=usage[0], completion_tokens=usage[1],
                              total_tokens=sum(usage)))


class _Stream:
    def __init__(self, tokens: list[str]):
        self.tokens = tokens

    def __aiter__(self):
        async def gen():
            for t in self.tokens:
                yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=t),
                                                               finish_reason=None)],
                                      x_groq=None, usage=None)
            yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=None),
                                                           finish_reason="stop")],
                                  x_groq=SimpleNamespace(usage=SimpleNamespace(
                                      prompt_tokens=40, completion_tokens=10, total_tokens=50)),
                                  usage=None)
        return gen()


class FakeGroq:
    """Minimal stand-in for groq.AsyncGroq. `script` is a list of callables or values
    consumed per create() call; values that are exceptions are raised."""

    def __init__(self, models=None):
        models = models or tuple(settings.model_allowlist)
        self.calls: list[dict] = []
        self.script: list = []
        self.default_text = "Third normal form removes transitive dependencies [S1]."
        self._models = models
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))
        self.models = SimpleNamespace(list=self._list)

    async def _list(self):
        return SimpleNamespace(data=[SimpleNamespace(id=m, active=True, context_window=8192,
                                                     owned_by="test") for m in self._models])

    async def _create(self, **kw):
        self.calls.append(kw)
        item = self.script.pop(0) if self.script else None
        if isinstance(item, BaseException):
            raise item
        if callable(item):
            item = item(**kw)
        if kw.get("stream"):
            text = item if isinstance(item, str) else self.default_text
            return _Stream([w + " " for w in text.split(" ")])
        if item is None or isinstance(item, str):
            return completion(item if isinstance(item, str) else self.default_text,
                              kw["model"])
        return item


@pytest.fixture
def fake_groq(monkeypatch):
    fake = FakeGroq()
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test-key")
    monkeypatch.setattr(llm_service, "_client", fake)
    monkeypatch.setattr(llm_service, "_models", None)
    yield fake
    llm_service._models = None


def rate_limit_error(retry_after: str | None = "0"):
    import groq

    headers = {"retry-after": retry_after} if retry_after is not None else {}
    resp = httpx.Response(429, headers=headers,
                          request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat"))
    return groq.RateLimitError("rate limited", response=resp, body=None)
