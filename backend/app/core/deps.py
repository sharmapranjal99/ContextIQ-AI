"""FastAPI dependencies: database handle, current user, role checks."""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pymongo.asynchronous.database import AsyncDatabase

from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.core.security import decode_access_token
from app.database.mongo import get_db
from app.models.enums import Role
from app.utils.common import to_object_id

_bearer = HTTPBearer(auto_error=False)

DB = Annotated[AsyncDatabase, Depends(get_db)]


async def get_current_user(
    request: Request,
    db: DB,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> dict[str, Any]:
    if creds is None or creds.scheme.lower() != "bearer":
        raise UnauthorizedError("Authentication required")
    payload = decode_access_token(creds.credentials)
    user = await db.users.find_one({"_id": to_object_id(payload["sub"], "User")})
    if not user:
        raise UnauthorizedError("User no longer exists", code="invalid_token")
    if not user.get("is_active", True):
        raise ForbiddenError("This account has been disabled", code="account_disabled")
    if int(payload.get("tv", 0)) != int(user.get("token_version", 0)):
        raise UnauthorizedError("Session has been revoked", code="token_revoked")
    request.state.user_id = str(user["_id"])
    return user


CurrentUser = Annotated[dict, Depends(get_current_user)]


async def require_admin(user: CurrentUser) -> dict[str, Any]:
    if user.get("role") != Role.ADMIN:
        raise ForbiddenError("Administrator privileges required")
    return user


AdminUser = Annotated[dict, Depends(require_admin)]
