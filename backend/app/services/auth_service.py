"""Authentication: registration, login, rotating refresh tokens, password reset."""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.config import settings
from app.core.exceptions import (ConflictError, ForbiddenError, UnauthorizedError,
                                 ValidationAppError)
from app.core.security import (create_access_token, generate_opaque_token, hash_password,
                               hash_token, password_needs_rehash, verify_password)
from app.models.enums import NotificationType, Role
from app.services.email_service import send_email
from app.services.notifications import log_event, notify
from app.utils.common import utcnow

logger = logging.getLogger("contextiq.auth")

# A real Argon2 hash used to equalise timing when the email does not exist.
_DUMMY_HASH = hash_password("timing-equaliser-password-1")


def normalize_email(email: str) -> str:
    return email.strip().lower()


async def register_user(db: AsyncDatabase, full_name: str, email: str, password: str,
                        role: Role = Role.USER) -> dict:
    email = normalize_email(email)
    now = utcnow()
    user = {
        "full_name": full_name, "email": email, "password_hash": hash_password(password),
        "role": str(role), "is_active": True, "token_version": 0,
        "created_at": now, "updated_at": now, "last_login_at": None,
    }
    try:
        res = await db.users.insert_one(user)
    except DuplicateKeyError as exc:
        raise ConflictError("An account with this email already exists",
                            code="email_taken") from exc
    user["_id"] = res.inserted_id
    await log_event(db, "user.registered", user_id=res.inserted_id, category="auth")
    return user


async def authenticate(db: AsyncDatabase, email: str, password: str) -> dict:
    user = await db.users.find_one({"email": normalize_email(email)})
    if not user:
        verify_password(password, _DUMMY_HASH)
        raise UnauthorizedError("Invalid email or password", code="invalid_credentials")
    if not verify_password(password, user["password_hash"]):
        await log_event(db, "auth.login_failed", level="warning", user_id=user["_id"],
                        category="auth")
        raise UnauthorizedError("Invalid email or password", code="invalid_credentials")
    if not user.get("is_active", True):
        raise ForbiddenError("This account has been disabled", code="account_disabled")
    updates = {"last_login_at": utcnow()}
    if password_needs_rehash(user["password_hash"]):
        updates["password_hash"] = hash_password(password)
    await db.users.update_one({"_id": user["_id"]}, {"$set": updates})
    user.update(updates)
    await log_event(db, "auth.login", user_id=user["_id"], category="auth")
    return user


async def issue_session(db: AsyncDatabase, user: dict, remember_me: bool,
                        family_id: str | None = None, user_agent: str = "") -> dict:
    """Create an access token + rotating refresh token + session-bound CSRF token."""
    access, expires_in = create_access_token(str(user["_id"]), user["role"],
                                             int(user.get("token_version", 0)))
    refresh = generate_opaque_token()
    csrf = generate_opaque_token(24)
    lifetime = (timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS) if remember_me
                else timedelta(hours=settings.REFRESH_TOKEN_SHORT_EXPIRE_HOURS))
    now = utcnow()
    await db.refresh_tokens.insert_one({
        "user_id": user["_id"], "token_hash": hash_token(refresh),
        "csrf_hash": hash_token(csrf), "family_id": family_id or uuid.uuid4().hex,
        "remember_me": remember_me, "created_at": now, "expires_at": now + lifetime,
        "revoked_at": None, "user_agent": user_agent[:200],
    })
    return {"access_token": access, "expires_in": expires_in, "refresh_token": refresh,
            "csrf_token": csrf, "remember_me": remember_me,
            "refresh_max_age": int(lifetime.total_seconds()) if remember_me else None}


async def rotate_refresh(db: AsyncDatabase, refresh_token: str | None, csrf_token: str | None,
                         user_agent: str = "") -> tuple[dict, dict]:
    if not refresh_token:
        raise UnauthorizedError("No active session", code="no_session")
    doc = await db.refresh_tokens.find_one({"token_hash": hash_token(refresh_token)})
    if not doc or doc["expires_at"] < utcnow():
        raise UnauthorizedError("Session expired", code="session_expired")
    if not csrf_token or hash_token(csrf_token) != doc.get("csrf_hash"):
        raise ForbiddenError("CSRF validation failed", code="csrf_failed")
    if doc.get("revoked_at"):
        # Reuse of a rotated token => possible theft. Revoke the whole family.
        await db.refresh_tokens.update_many({"family_id": doc["family_id"]},
                                            {"$set": {"revoked_at": utcnow()}})
        await log_event(db, "auth.refresh_reuse_detected", level="warning",
                        user_id=doc["user_id"], category="auth")
        raise UnauthorizedError("Session revoked", code="session_revoked")
    user = await db.users.find_one({"_id": doc["user_id"]})
    if not user or not user.get("is_active", True):
        raise UnauthorizedError("Session no longer valid", code="session_revoked")
    await db.refresh_tokens.update_one({"_id": doc["_id"]}, {"$set": {"revoked_at": utcnow()}})
    session = await issue_session(db, user, doc.get("remember_me", False), doc["family_id"],
                                  user_agent)
    return user, session


async def revoke_refresh(db: AsyncDatabase, refresh_token: str | None) -> None:
    if refresh_token:
        await db.refresh_tokens.update_one({"token_hash": hash_token(refresh_token)},
                                           {"$set": {"revoked_at": utcnow()}})


async def revoke_all_sessions(db: AsyncDatabase, user_id: ObjectId) -> None:
    """Invalidate refresh tokens and (via token_version) outstanding access tokens."""
    await db.refresh_tokens.update_many({"user_id": user_id, "revoked_at": None},
                                        {"$set": {"revoked_at": utcnow()}})
    await db.users.update_one({"_id": user_id}, {"$inc": {"token_version": 1}})


async def request_password_reset(db: AsyncDatabase, email: str) -> dict:
    """Always returns the same public response to avoid account enumeration."""
    user = await db.users.find_one({"email": normalize_email(email)})
    delivery = "smtp" if settings.smtp_configured else "unavailable"
    if user and user.get("is_active", True):
        token = generate_opaque_token(32)
        now = utcnow()
        await db.password_reset_tokens.delete_many({"user_id": user["_id"]})
        await db.password_reset_tokens.insert_one({
            "user_id": user["_id"], "token_hash": hash_token(token), "created_at": now,
            "expires_at": now + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
        })
        link = f"{settings.FRONTEND_URL.rstrip('/')}/reset-password?token={token}"
        if settings.smtp_configured:
            sent = await send_email(
                user["email"], "Reset your ContextIQ AI password",
                f"Hi {user['full_name']},\n\nUse this link to reset your password "
                f"(valid {settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes):\n{link}\n\n"
                "If you did not request this, you can ignore this email.")
            if not sent:
                delivery = "failed"
        elif settings.APP_ENV == "development":
            # Local development only: the link goes to the server console, never the response.
            logger.warning("[DEV ONLY] SMTP not configured. Password reset link for %s: %s",
                           user["email"], link)
        await log_event(db, "auth.password_reset_requested", user_id=user["_id"],
                        category="auth")
    return {"email_delivery": delivery}


async def reset_password(db: AsyncDatabase, token: str, new_password: str) -> None:
    doc = await db.password_reset_tokens.find_one_and_delete({"token_hash": hash_token(token)})
    if not doc or doc["expires_at"] < utcnow():
        raise ValidationAppError("This reset link is invalid or has expired",
                                 code="invalid_reset_token")
    await db.users.update_one({"_id": doc["user_id"]},
                              {"$set": {"password_hash": hash_password(new_password),
                                        "updated_at": utcnow()}})
    await revoke_all_sessions(db, doc["user_id"])
    await notify(db, doc["user_id"], NotificationType.ACCOUNT, "Password reset",
                 "Your password was reset and all sessions were signed out.")
    await log_event(db, "auth.password_reset", user_id=doc["user_id"], category="auth")


async def change_password(db: AsyncDatabase, user: dict, current: str, new: str) -> None:
    if not verify_password(current, user["password_hash"]):
        raise ValidationAppError("Current password is incorrect", code="wrong_password")
    if verify_password(new, user["password_hash"]):
        raise ValidationAppError("New password must differ from the current one")
    await db.users.update_one({"_id": user["_id"]},
                              {"$set": {"password_hash": hash_password(new),
                                        "updated_at": utcnow()}})
    await revoke_all_sessions(db, user["_id"])
    await notify(db, user["_id"], NotificationType.ACCOUNT, "Password changed",
                 "Your password was changed. Other sessions were signed out.")
    await log_event(db, "auth.password_changed", user_id=user["_id"], category="auth")
