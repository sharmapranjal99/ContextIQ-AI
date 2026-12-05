import json

import pytest

from app.config import settings
from app.rag.llm import LLMError, llm_service
from tests.conftest import API, rate_limit_error


async def test_three_retrieval_modes_and_scores(client, user, indexed_kb):
    kb_id = indexed_kb["kb"]["id"]
    for mode in ("semantic", "keyword", "hybrid"):
        r = await client.post(f"{API}/rag/search", headers=user["headers"], json={
            "knowledge_base_id": kb_id, "query": "transitive dependencies third normal form",
            "mode": mode, "top_k": 3, "threshold": None})
        assert r.status_code == 200
        res = r.json()["results"]
        assert res, mode
        top = res[0]
        assert "transitive" in top["text"].lower()
        assert top["similarity"] is not None  # cosine filled for every mode
        if mode == "keyword":
            assert top["bm25_score"] > 0 and top["rrf_score"] is None
        if mode == "hybrid":
            assert top["rrf_score"] is not None


async def test_query_without_groq_key_fails_honestly(client, user, indexed_kb):
    r = await client.post(f"{API}/rag/query", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "question": "What does third normal form remove?",
        "threshold": 0.0})
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "llm_not_configured"


async def test_no_relevant_context_skips_llm(client, user, indexed_kb, fake_groq):
    r = await client.post(f"{API}/rag/query", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "question": "zebra migration patterns in kenya",
        "threshold": 0.95})
    body = r.json()
    assert r.status_code == 200
    assert body["llm_called"] is False and body["insufficient_context"] is True
    assert "do not contain enough information" in body["answer"]
    assert fake_groq.calls == []  # no free-tier quota used


async def test_grounded_answer_with_validated_citations(client, user, indexed_kb, fake_groq):
    fake_groq.script = ["3NF removes transitive dependencies [S1]. Invented claim [S9]."]
    r = await client.post(f"{API}/rag/query", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "question": "What does third normal form remove?",
        "threshold": 0.1})
    body = r.json()
    assert r.status_code == 200, body
    assert body["llm_called"] and body["grounded"]
    assert body["citations"]["cited"] == ["S1"] and body["citations"]["invalid_removed"] == ["S9"]
    assert "[S9]" not in body["answer"]
    assert body["usage"]["total_tokens"] == 70 and body["sources"][0]["cited"]
    keys = [s["key"] for s in body["trace"]]
    assert keys[:3] == ["query", "access", "rewrite"] and "llm" in keys and keys[-1] == "citations"
    # prompt sent to Groq contains delimited sources + guardrails, never secrets
    sent = json.dumps(fake_groq.calls[-1]["messages"])
    assert "<source id=\\\"S1\\\"" in sent and "untrusted" in sent
    assert settings.JWT_SECRET_KEY not in sent and "test-key" not in sent
    # identical query is served from the user-scoped cache
    r2 = await client.post(f"{API}/rag/query", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "question": "What does third normal form remove?",
        "threshold": 0.1})
    assert r2.json()["cached"] is True and len(fake_groq.calls) == 1


async def test_compare_with_and_without_rag(client, user, indexed_kb, fake_groq):
    fake_groq.script = ["Grounded [S1].", "Ungrounded general answer."]
    r = await client.post(f"{API}/rag/compare", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "question": "What is third normal form?", "threshold": 0.1})
    body = r.json()
    assert body["with_rag"]["grounded"] is True
    assert body["without_rag"]["grounded"] is False and "Ungrounded" in body["without_rag"]["label"]
    assert "<source" not in json.dumps(fake_groq.calls[-1]["messages"])  # no context sent


async def test_streaming_chat_persists_conversation(client, user, indexed_kb, fake_groq):
    fake_groq.script = ["Third normal form removes transitive dependencies [S1]."]
    async with client.stream("POST", f"{API}/rag/stream", headers=user["headers"], json={
            "knowledge_base_id": indexed_kb["kb"]["id"], "question": "Explain 3NF", "threshold": 0.1}) as r:
        assert r.status_code == 200
        raw = "".join([chunk async for chunk in r.aiter_text()])
    events = [blk.split("\n")[0].removeprefix("event: ") for blk in raw.strip().split("\n\n")]
    assert events[0] == "conversation" and "token" in events and events[-1] == "done"
    done = json.loads(raw.strip().split("\n\n")[-1].split("data: ", 1)[1])
    conv_id = done["conversation_id"]
    conv = (await client.get(f"{API}/conversations/{conv_id}", headers=user["headers"])).json()
    roles = [m["role"] for m in conv["messages"]]
    assert roles == ["user", "assistant"]
    msg = conv["messages"][1]
    assert "transitive" in msg["content"] and msg["sources"] and msg["grounded"]

    # follow-up uses history (query rewriting via small model, mocked)
    fake_groq.script = ["What is Boyce-Codd normal form?", "BCNF is stricter [S1]."]
    async with client.stream("POST", f"{API}/rag/stream", headers=user["headers"], json={
            "knowledge_base_id": indexed_kb["kb"]["id"], "question": "and the stricter one?",
            "conversation_id": conv_id, "threshold": 0.0}) as r:
        raw2 = "".join([c async for c in r.aiter_text()])
    assert "rewritten_query" in raw2
    conv = (await client.get(f"{API}/conversations/{conv_id}", headers=user["headers"])).json()
    assert len(conv["messages"]) == 4

    # feedback, bookmark, export, rename, delete
    mid = conv["messages"][1]["id"]
    assert (await client.put(f"{API}/messages/{mid}/feedback", headers=user["headers"], json={"rating": "up"})).status_code == 200
    bm = await client.post(f"{API}/bookmarks", headers=user["headers"], json={"message_id": mid, "note": "useful"})
    assert bm.status_code == 201
    assert (await client.post(f"{API}/bookmarks", headers=user["headers"], json={"message_id": mid})).status_code == 409
    md = await client.get(f"{API}/conversations/{conv_id}/export", headers=user["headers"], params={"format": "markdown"})
    assert md.status_code == 200 and "## You" in md.text
    js = await client.get(f"{API}/conversations/{conv_id}/export", headers=user["headers"], params={"format": "json"})
    assert json.loads(js.text)["id"] == conv_id
    assert (await client.patch(f"{API}/conversations/{conv_id}", headers=user["headers"], json={"title": "3NF"})).json()["title"] == "3NF"
    assert (await client.delete(f"{API}/conversations/{conv_id}", headers=user["headers"])).status_code == 204
    assert (await client.get(f"{API}/bookmarks", headers=user["headers"])).json()["total"] == 0


async def test_stream_reports_llm_failure_without_fake_answer(client, user, indexed_kb, fake_groq):
    fake_groq.script = [rate_limit_error("60")] * 4  # every free model rate limited
    async with client.stream("POST", f"{API}/rag/stream", headers=user["headers"], json={
            "knowledge_base_id": indexed_kb["kb"]["id"], "question": "Explain 3NF", "threshold": 0.1}) as r:
        raw = "".join([c async for c in r.aiter_text()])
    assert "event: error" in raw and "llm_rate_limited" in raw
    assert "event: done" not in raw


# ---------------- LLMService free-tier behaviour ----------------
async def test_llm_retries_after_short_retry_after(fake_groq):
    fake_groq.script = [rate_limit_error("0"), "ok after retry"]
    res = await llm_service.chat([{"role": "user", "content": "hi"}])
    assert res.text == "ok after retry" and res.attempts == 2 and not res.fallback_used


async def test_llm_falls_back_to_next_free_model(fake_groq):
    fake_groq.script = [rate_limit_error("120"), "from fallback"]
    res = await llm_service.chat([{"role": "user", "content": "hi"}])
    assert res.fallback_used and res.model == settings.fallback_models[0]
    assert [c["model"] for c in fake_groq.calls] == [settings.GROQ_MODEL, settings.fallback_models[0]]


async def test_llm_all_models_exhausted(fake_groq):
    fake_groq.script = [rate_limit_error(None)] * 6
    with pytest.raises(LLMError) as e:
        await llm_service.chat([{"role": "user", "content": "hi"}])
    assert e.value.code == "llm_rate_limited" and e.value.status_code == 429


async def test_llm_timeout_retries_then_fails(fake_groq, monkeypatch):
    import groq
    import httpx

    monkeypatch.setattr("app.rag.llm.asyncio.sleep", _no_sleep)
    err = groq.APITimeoutError(request=httpx.Request("POST", "https://api.groq.com"))
    fake_groq.script = [err] * 10
    with pytest.raises(LLMError) as e:
        await llm_service.chat([{"role": "user", "content": "hi"}])
    assert e.value.code == "llm_unavailable"
    assert len(fake_groq.calls) == (settings.GROQ_MAX_RETRIES + 1) * len(settings.model_allowlist)


async def test_llm_rejects_non_allowlisted_model(fake_groq):
    with pytest.raises(LLMError) as e:
        await llm_service.chat([{"role": "user", "content": "x"}], model="some-paid-model")
    assert e.value.code == "model_not_allowed"


async def test_models_endpoint_intersects_allowlist(client, user, fake_groq):
    fake_groq._models = (settings.GROQ_MODEL,)  # fallback not offered by the provider
    llm_service._models = None
    r = await client.get(f"{API}/rag/models", headers=user["headers"], params={"refresh": True})
    models = {m["id"]: m for m in r.json()["models"]}
    assert models[settings.GROQ_MODEL]["available"] is True
    assert models[settings.fallback_models[0]]["available"] is False


async def _no_sleep(_):
    return None
