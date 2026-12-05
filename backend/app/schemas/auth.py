from __future__ import annotations

import re

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

_PW_RULE = "Password must be 8-128 characters and include a letter and a number"


def validate_password_strength(v: str) -> str:
    if not (8 <= len(v) <= 128) or not re.search(r"[A-Za-z]", v) or not re.search(r"\d", v):
        raise ValueError(_PW_RULE)
    return v


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: str
    confirm_password: str

    @field_validator("full_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("Full name must be at least 2 characters")
        return v

    @field_validator("password")
    @classmethod
    def _pw(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def _match(self) -> "RegisterRequest":
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    remember_me: bool = False


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str
    confirm_password: str

    @field_validator("password")
    @classmethod
    def _pw(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def _match(self) -> "ResetPasswordRequest":
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str
    confirm_password: str

    @field_validator("new_password")
    @classmethod
    def _pw(cls, v: str) -> str:
        return validate_password_strength(v)

    @model_validator(mode="after")
    def _match(self) -> "ChangePasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


class DeleteAccountRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    confirm: str = Field(description="Must be the literal text DELETE")

    @field_validator("confirm")
    @classmethod
    def _confirm(cls, v: str) -> str:
        if v != "DELETE":
            raise ValueError("Type DELETE to confirm")
        return v


class UserOut(BaseModel):
    id: str
    full_name: str
    email: str
    role: str
    is_active: bool
    has_avatar: bool = False
    created_at: str
    last_login_at: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    csrf_token: str
    user: UserOut


def user_out(user: dict) -> UserOut:
    """Public projection of a user. Never includes password hashes or tokens."""
    def iso(v):
        return v.isoformat() if v else None
    return UserOut(
        id=str(user["_id"]), full_name=user["full_name"], email=user["email"],
        role=user.get("role", "user"), is_active=user.get("is_active", True),
        has_avatar=bool(user.get("avatar_file_id")),
        created_at=iso(user.get("created_at")) or "",
        last_login_at=iso(user.get("last_login_at")),
    )
