import asyncio

from app.models.enums import Role
from app.services.auth_service import register_user
from tests.conftest import API, PASSWORD, register


async def _admin(client, db):
    import uuid

    email = f"admin-{uuid.uuid4().hex[:8]}@example.com"
    await register_user(db, "Admin", email, PASSWORD, role=Role.ADMIN)
    r = await client.post(f"{API}/auth/login", json={"email": email, "password": PASSWORD})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_admin_routes_forbidden_for_users(client, user):
    for path in ("/admin/stats", "/admin/users", "/admin/health", "/admin/logs", "/admin/failed-jobs"):
        assert (await client.get(f"{API}{path}", headers=user["headers"])).status_code == 403, path


async def test_admin_can_disable_user_with_confirmation(client, db):
    h = await _admin(client, db)
    target = await register(client, "Target")
    stats = await client.get(f"{API}/admin/stats", headers=h)
    assert stats.status_code == 200 and stats.json()["users"]["total"] >= 2
    users = (await client.get(f"{API}/admin/users", headers=h, params={"q": target["email"]})).json()
    assert "password_hash" not in users["items"][0]
    bad = await client.patch(f"{API}/admin/users/{target['id']}", headers=h,
                             json={"is_active": False, "confirm_email": "wrong@example.com"})
    assert bad.status_code == 422
    ok = await client.patch(f"{API}/admin/users/{target['id']}", headers=h,
                            json={"is_active": False, "confirm_email": target["email"]})
    assert ok.status_code == 200
    assert (await client.get(f"{API}/auth/me", headers=target["headers"])).status_code in (401, 403)
    login = await client.post(f"{API}/auth/login", json={"email": target["email"], "password": PASSWORD})
    assert login.status_code == 403
    health = await client.get(f"{API}/admin/health", headers=h)
    assert health.json()["mongodb"]["ok"] is True


async def test_admin_cannot_read_user_content(client, db, user, indexed_kb):
    h = await _admin(client, db)
    # admin endpoints never expose document content; user-scoped endpoints stay owner-only
    assert (await client.get(f"{API}/documents/{indexed_kb['doc']['id']}", headers=h)).status_code == 404
    assert (await client.get(f"{API}/knowledge-bases/{indexed_kb['kb']['id']}", headers=h)).status_code == 404


async def test_analytics_are_real_and_exportable(client, user, indexed_kb):
    await client.post(f"{API}/rag/search", headers=user["headers"],
                      json={"knowledge_base_id": indexed_kb["kb"]["id"], "query": "b-tree index"})
    r = await client.get(f"{API}/analytics", headers=user["headers"])
    body = r.json()
    assert body["summary"]["total_queries"] >= 1
    assert body["summary"]["avg_generation_ms"] is None  # no LLM call happened
    csv = await client.get(f"{API}/analytics/export", headers=user["headers"])
    assert csv.status_code == 200 and csv.text.startswith("timestamp,source")
    traces = (await client.get(f"{API}/rag/traces", headers=user["headers"])).json()
    assert traces["total"] >= 1


async def test_evaluation_run_deterministic_metrics(client, user, indexed_kb):
    doc_id = indexed_kb["doc"]["id"]
    ds = await client.post(f"{API}/evaluation/datasets", headers=user["headers"], json={
        "knowledge_base_id": indexed_kb["kb"]["id"], "name": "DBMS eval",
        "questions": [
            {"question": "What does third normal form remove?", "expected_document_ids": [doc_id]},
            {"question": "What does ACID stand for?"},  # no ground truth -> no IR metrics
            {"question": "Foreign doc id is dropped", "expected_document_ids": ["0" * 24]},
        ]})
    assert ds.status_code == 201
    dsj = ds.json()
    assert dsj["questions"][2]["expected_document_ids"] == []  # not owned -> removed
    run = await client.post(f"{API}/evaluation/runs", headers=user["headers"],
                            json={"dataset_id": dsj["id"], "mode": "hybrid", "top_k": 3})
    assert run.status_code == 202
    run_id = run.json()["id"]
    for _ in range(200):
        detail = (await client.get(f"{API}/evaluation/runs/{run_id}", headers=user["headers"])).json()
        if detail["status"] in ("completed", "failed"):
            break
        await asyncio.sleep(0.2)
    assert detail["status"] == "completed", detail.get("error")
    s = detail["summary"]
    assert s["with_ground_truth"] == 1 and s["hit_rate_at_k"] == 1.0 and s["mrr"] == 1.0
    assert s["answer_similarity"] is None and s["llm_faithfulness"] is None
    no_gt = [r for r in detail["results"] if r["question"].startswith("What does ACID")][0]
    assert no_gt["precision_at_k"] is None
    csv = await client.get(f"{API}/evaluation/runs/{run_id}/export", headers=user["headers"])
    assert "LLM-estimated" in csv.text
    notes = (await client.get(f"{API}/notifications", headers=user["headers"])).json()
    assert any(n["type"] == "evaluation_completed" for n in notes["items"])


async def test_settings_roundtrip_and_model_allowlist(client, user):
    s = (await client.get(f"{API}/settings", headers=user["headers"])).json()
    assert s["theme"] == "dark" and s["default_top_k"] == 5
    s["default_top_k"] = 8
    s["theme"] = "light"
    r = await client.put(f"{API}/settings", headers=user["headers"], json=s)
    assert r.status_code == 200 and r.json()["default_top_k"] == 8
    s["default_model"] = "gpt-4-paid"
    assert (await client.put(f"{API}/settings", headers=user["headers"], json=s)).status_code == 422


async def test_health_endpoint(client):
    r = await client.get(f"{API}/health")
    assert r.status_code == 200 and r.json()["services"]["mongodb"] is True
