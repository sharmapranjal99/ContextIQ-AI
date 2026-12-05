from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Header, Request, Response, status

from app.config import settings
from app.core.deps import DB, CurrentUser
from app.core.exceptions import ForbiddenError
from app.core.rate_limit import auth_rate_limit
from app.core.security import hash_token
from app.schemas.auth import (ForgotPasswordRequest, LoginRequest, RegisterRequest,
                              ResetPasswordRequest, TokenResponse, UserOut, user_out)
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])

REFRESH_COOKIE = "ciq_refresh"
COOKIE_PATH = f"{settings.API_PREFIX}/auth"


def _set_refresh_cookie(response: Response, session: dict) -> None:
    response.set_cookie(
        REFRESH_COOKIE, session["refresh_token"], max_age=session["refresh_max_age"],
        httponly=True, secure=settings.COOKIE_SECURE, samesite=settings.COOKIE_SAMESITE,
        path=COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH, httponly=True,
                           secure=settings.COOKIE_SECURE, samesite=settings.COOKIE_SAMESITE)


def _token_response(user: dict, session: dict) -> TokenResponse:
    return TokenResponse(access_token=session["access_token"], expires_in=session["expires_in"],
                         csrf_token=session["csrf_token"], user=user_out(user))


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(auth_rate_limit("register", 5))])
async def register(body: RegisterRequest, request: Request, response: Response, db: DB):
    user = await auth_service.register_user(db, body.full_name, body.email, body.password)
    session = await auth_service.issue_session(db, user, remember_me=False,
                                               user_agent=request.headers.get("user-agent", ""))
    _set_refresh_cookie(response, session)
    return _token_response(user, session)


@router.post("/login", response_model=TokenResponse,
             dependencies=[Depends(auth_rate_limit("login"))])
async def login(body: LoginRequest, request: Request, response: Response, db: DB):
    user = await auth_service.authenticate(db, body.email, body.password)
    session = await auth_service.issue_session(db, user, body.remember_me,
                                               user_agent=request.headers.get("user-agent", ""))
    _set_refresh_cookie(response, session)
    return _token_response(user, session)


@router.post("/refresh", response_model=TokenResponse,
             dependencies=[Depends(auth_rate_limit("refresh", 60))])
async def refresh(request: Request, response: Response, db: DB,
                  ciq_refresh: Annotated[str | None, Cookie()] = None,
                  x_csrf_token: Annotated[str | None, Header()] = None):
    try:
        user, session = await auth_service.rotate_refresh(
            db, ciq_refresh, x_csrf_token, request.headers.get("user-agent", ""))
    except Exception:
        _clear_refresh_cookie(response)
        raise
    _set_refresh_cookie(response, session)
    return _token_response(user, session)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(response: Response, db: DB,
                 ciq_refresh: Annotated[str | None, Cookie()] = None,
                 x_csrf_token: Annotated[str | None, Header()] = None):
    if ciq_refresh:
        doc = await db.refresh_tokens.find_one({"token_hash": hash_token(ciq_refresh)})
        if doc and (not x_csrf_token or hash_token(x_csrf_token) != doc.get("csrf_hash")):
            raise ForbiddenError("CSRF validation failed", code="csrf_failed")
        await auth_service.revoke_refresh(db, ciq_refresh)
    _clear_refresh_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser):
    return user_out(user)


@router.post("/forgot-password", dependencies=[Depends(auth_rate_limit("forgot", 5))])
async def forgot_password(body: ForgotPasswordRequest, db: DB):
    result = await auth_service.request_password_reset(db, body.email)
    delivery = result["email_delivery"]
    if delivery == "smtp":
        msg = "If an account exists for this email, a reset link has been sent."
    elif delivery == "failed":
        msg = "Email delivery failed. Please try again later or contact the administrator."
    else:
        msg = ("Password reset emails are not available: SMTP is not configured on this "
               "server. Contact the administrator.")
        if settings.APP_ENV == "development":
            msg += " (Development mode: if the account exists, the reset link was written to "
            msg += "the backend console log.)"
    return {"email_delivery": delivery, "message": msg}


@router.post("/reset-password", dependencies=[Depends(auth_rate_limit("reset", 10))])
async def reset_password(body: ResetPasswordRequest, db: DB):
    await auth_service.reset_password(db, body.token, body.password)
    return {"message": "Password updated. You can now sign in."}


@router.get("/config")
async def auth_config():
    """Public, non-secret capability flags for the auth UI."""
    return {"password_reset_email_available": settings.smtp_configured}
