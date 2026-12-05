from app.core.rate_limit import limiter
from tests.conftest import API, PASSWORD, register


async def test_register_returns_tokens_and_hides_hash(client):
    u = await register(client)
    r = await client.get(f"{API}/auth/me", headers=u["headers"])
    assert r.status_code == 200
    body = r.json()
    assert body["email"] == u["email"]
    assert "password_hash" not in body and "password" not in body
    assert body["role"] == "user"


async def test_duplicate_email_rejected(client):
    u = await register(client)
    r = await client.post(f"{API}/auth/register", json={
        "full_name": "Dup", "email": u["email"].upper(), "password": PASSWORD,
        "confirm_password": PASSWORD})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "email_taken"


async def test_register_validation(client):
    bad = [
        {"full_name": "A", "email": "a@example.com", "password": PASSWORD, "confirm_password": PASSWORD},
        {"full_name": "Valid", "email": "not-an-email", "password": PASSWORD, "confirm_password": PASSWORD},
        {"full_name": "Valid", "email": "x@example.com", "password": "short", "confirm_password": "short"},
        {"full_name": "Valid", "email": "y@example.com", "password": "nodigitshere", "confirm_password": "nodigitshere"},
        {"full_name": "Valid", "email": "z@example.com", "password": PASSWORD, "confirm_password": "Different1"},
    ]
    for body in bad:
        r = await client.post(f"{API}/auth/register", json=body)
        assert r.status_code == 422, body
        assert r.json()["error"]["code"] == "validation_error"


async def test_login_success_and_failure(client):
    u = await register(client)
    ok = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": PASSWORD})
    assert ok.status_code == 200 and ok.json()["access_token"]
    assert "ciq_refresh" in ok.cookies or "ciq_refresh" in client.cookies
    bad = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": "Wrong123"})
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "invalid_credentials"
    missing = await client.post(f"{API}/auth/login", json={"email": "nobody@example.com",
                                                            "password": "Wrong123"})
    assert missing.status_code == 401  # same response: no account enumeration


async def test_protected_routes_require_auth(client):
    for path in ("/auth/me", "/knowledge-bases", "/documents", "/dashboard", "/conversations"):
        r = await client.get(f"{API}{path}")
        assert r.status_code == 401, path
    r = await client.get(f"{API}/auth/me", headers={"Authorization": "Bearer garbage"})
    assert r.status_code == 401


async def test_refresh_requires_csrf_and_rotates(client):
    u = await register(client)
    no_csrf = await client.post(f"{API}/auth/refresh")
    assert no_csrf.status_code == 403
    # failed CSRF clears the cookie; log in again to get a fresh session
    login = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": PASSWORD})
    csrf = login.json()["csrf_token"]
    old_cookie = client.cookies.get("ciq_refresh")
    r = await client.post(f"{API}/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 200
    new_csrf = r.json()["csrf_token"]
    assert new_csrf != csrf
    assert client.cookies.get("ciq_refresh") != old_cookie
    # reuse of the rotated (old) refresh token is detected and revokes the family
    client.cookies.set("ciq_refresh", old_cookie, path=f"{API}/auth")
    reuse = await client.post(f"{API}/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert reuse.status_code == 401


async def test_logout_revokes_refresh(client):
    u = await register(client)
    login = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": PASSWORD})
    csrf = login.json()["csrf_token"]
    cookie = client.cookies.get("ciq_refresh")
    r = await client.post(f"{API}/auth/logout", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 204
    client.cookies.set("ciq_refresh", cookie, path=f"{API}/auth")
    again = await client.post(f"{API}/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert again.status_code == 401


async def test_change_password_revokes_existing_tokens(client):
    u = await register(client)
    r = await client.post(f"{API}/profile/change-password", headers=u["headers"], json={
        "current_password": PASSWORD, "new_password": "NewPassw0rd!", "confirm_password": "NewPassw0rd!"})
    assert r.status_code == 200
    stale = await client.get(f"{API}/auth/me", headers=u["headers"])
    assert stale.status_code == 401
    ok = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": "NewPassw0rd!"})
    assert ok.status_code == 200


async def test_forgot_password_is_honest_without_smtp(client, db):
    u = await register(client)
    r = await client.post(f"{API}/auth/forgot-password", json={"email": u["email"]})
    assert r.status_code == 200
    body = r.json()
    assert body["email_delivery"] == "unavailable"
    assert set(body) == {"email_delivery", "message"}  # never exposes the reset token
    # unknown emails get the identical response (no enumeration)
    r2 = await client.post(f"{API}/auth/forgot-password", json={"email": "ghost@example.com"})
    assert r2.json()["email_delivery"] == body["email_delivery"]
    assert await db.password_reset_tokens.count_documents({}) >= 1


async def test_reset_password_with_valid_and_invalid_token(client, db):
    from datetime import timedelta

    from app.core.security import generate_opaque_token, hash_token
    from app.utils.common import to_object_id, utcnow

    u = await register(client)
    token = generate_opaque_token(32)
    await db.password_reset_tokens.insert_one({
        "user_id": to_object_id(u["id"]), "token_hash": hash_token(token),
        "created_at": utcnow(), "expires_at": utcnow() + timedelta(minutes=5)})
    bad = await client.post(f"{API}/auth/reset-password", json={
        "token": "x" * 40, "password": "Another1pass", "confirm_password": "Another1pass"})
    assert bad.status_code == 422
    ok = await client.post(f"{API}/auth/reset-password", json={
        "token": token, "password": "Another1pass", "confirm_password": "Another1pass"})
    assert ok.status_code == 200
    reused = await client.post(f"{API}/auth/reset-password", json={
        "token": token, "password": "Another1pass", "confirm_password": "Another1pass"})
    assert reused.status_code == 422  # single use
    login = await client.post(f"{API}/auth/login", json={"email": u["email"], "password": "Another1pass"})
    assert login.status_code == 200


async def test_login_rate_limited(client):
    limiter.reset()
    codes = []
    for _ in range(12):
        r = await client.post(f"{API}/auth/login", json={"email": "rl@example.com", "password": "Wrong123"})
        codes.append(r.status_code)
    assert 429 in codes
    limiter.reset()


async def test_account_deletion_removes_data(client, db):
    u = await register(client)
    kb = await client.post(f"{API}/knowledge-bases", headers=u["headers"], json={"name": "Temp"})
    assert kb.status_code == 201
    wrong = await client.request("DELETE", f"{API}/profile", headers=u["headers"],
                                 json={"password": "nope", "confirm": "DELETE"})
    assert wrong.status_code == 422
    r = await client.request("DELETE", f"{API}/profile", headers=u["headers"],
                             json={"password": PASSWORD, "confirm": "DELETE"})
    assert r.status_code == 204
    from app.utils.common import to_object_id

    uid = to_object_id(u["id"])
    assert await db.users.count_documents({"_id": uid}) == 0
    assert await db.knowledge_bases.count_documents({"user_id": uid}) == 0
