"""Application configuration loaded from environment variables / .env file."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    # --- App ---
    APP_NAME: str = "ContextIQ AI"
    APP_ENV: Literal["development", "test", "production"] = "development"
    API_PREFIX: str = "/api/v1"
    LOG_LEVEL: str = "INFO"

    # --- MongoDB ---
    MONGODB_URI: str = "mongodb://127.0.0.1:27017"
    MONGODB_DATABASE: str = "contextiq_ai"

    # --- Auth ---
    JWT_SECRET_KEY: str = "dev-only-insecure-secret-change-me-please-0123456789"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    REFRESH_TOKEN_SHORT_EXPIRE_HOURS: int = 12  # when "remember me" is off
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    # Number of trusted reverse proxies in front of the app (0 = use the socket peer).
    # Render alone = 1; Vercel rewrite proxy -> Render = 2. Used for per-IP rate limits.
    TRUSTED_PROXY_HOPS: int = 0
    # Interactive API docs (/docs, /redoc, OpenAPI JSON). Off in production unless enabled.
    ENABLE_API_DOCS: bool | None = None
    # Where downloaded ONNX models are cached. Empty = per-user cache in the home folder.
    # On hosts with an ephemeral disk, point this inside the app folder and prefetch at build.
    MODEL_CACHE_DIR: str = ""

    # --- Groq (only external LLM provider) ---
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-120b"
    GROQ_FALLBACK_MODELS: str = "openai/gpt-oss-20b"
    GROQ_REWRITE_MODEL: str = "openai/gpt-oss-20b"
    GROQ_TIMEOUT_SECONDS: float = 45.0
    GROQ_MAX_RETRIES: int = 2
    # Reasoning models (e.g. openai/gpt-oss-*) spend hidden reasoning tokens from max_tokens.
    # "low" keeps answers fast and cheap on free-tier token-per-minute limits.
    GROQ_REASONING_EFFORT: Literal["low", "medium", "high"] = "low"

    # --- Embeddings / vectors (local, ONNX Runtime on CPU) ---
    EMBEDDING_MODEL: str = "sentence-transformers/all-MiniLM-L6-v2"
    EMBEDDING_BATCH_SIZE: int = 8
    ONNX_THREADS: int = 2              # CPU threads per ONNX inference
    RERANKER_MODEL: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    RERANK_MAX_CANDIDATES: int = 20    # upper bound on (query, chunk) pairs scored per query
    RERANKER_IDLE_UNLOAD_SECONDS: int = 300  # free the optional reranker after inactivity (0 = keep)
    CHROMA_CACHE_LIMIT_MB: int = 64    # LRU limit for loaded vector-index segments
    CHROMA_PERSIST_DIRECTORY: str = str(BACKEND_DIR / "data" / "chroma")
    CHROMA_SERVER_HOST: str = ""
    CHROMA_SERVER_PORT: int = 8001

    # --- Web ---
    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    # --- Limits & RAG defaults ---
    MAX_UPLOAD_SIZE_MB: int = 20
    MAX_FILES_PER_UPLOAD: int = 10
    MAX_DOCUMENTS_PER_USER: int = 200
    MAX_CONCURRENT_INDEXING_JOBS: int = 1
    MAX_CHUNKS_PER_DOCUMENT: int = 2000
    DEFAULT_CHUNK_SIZE: int = 800
    DEFAULT_CHUNK_OVERLAP: int = 150
    DEFAULT_TOP_K: int = 5
    DEFAULT_SIMILARITY_THRESHOLD: float = 0.25
    MAX_CONTEXT_TOKENS: int = 3000
    MAX_OUTPUT_TOKENS: int = 1024
    MAX_HISTORY_MESSAGES: int = 6
    RESPONSE_CACHE_SIZE: int = 64
    RESPONSE_CACHE_TTL_SECONDS: int = 1800
    BM25_CACHE_SIZE: int = 4
    MONGODB_MAX_POOL_SIZE: int = 10
    QUERY_RATE_LIMIT_PER_MINUTE: int = 20
    AUTH_RATE_LIMIT_PER_MINUTE: int = 10

    # --- SMTP (optional, free providers e.g. Gmail app password) ---
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_USE_TLS: bool = True

    # --- Derived helpers ---
    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def fallback_models(self) -> list[str]:
        return [m.strip() for m in self.GROQ_FALLBACK_MODELS.split(",") if m.strip()]

    @property
    def model_allowlist(self) -> list[str]:
        seen: list[str] = []
        for m in [self.GROQ_MODEL, *self.fallback_models]:
            if m and m not in seen:
                seen.append(m)
        return seen

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def groq_configured(self) -> bool:
        return bool(self.GROQ_API_KEY.strip())

    @property
    def smtp_configured(self) -> bool:
        return bool(self.SMTP_HOST and self.SMTP_FROM_EMAIL)

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"

    @field_validator("DEFAULT_SIMILARITY_THRESHOLD")
    @classmethod
    def _threshold_range(cls, v: float) -> float:
        if not -1.0 <= v <= 1.0:
            raise ValueError("DEFAULT_SIMILARITY_THRESHOLD must be within [-1, 1]")
        return v

    @field_validator("CHROMA_PERSIST_DIRECTORY")
    @classmethod
    def _abs_chroma(cls, v: str) -> str:
        path = Path(v)
        return str(path if path.is_absolute() else (BACKEND_DIR / path).resolve())

    @field_validator("MODEL_CACHE_DIR")
    @classmethod
    def _abs_model_cache(cls, v: str) -> str:
        if not v:
            return v
        path = Path(v)
        return str(path if path.is_absolute() else (BACKEND_DIR / path).resolve())

    @model_validator(mode="after")
    def _validate(self) -> "Settings":
        if self.DEFAULT_CHUNK_OVERLAP >= self.DEFAULT_CHUNK_SIZE:
            raise ValueError("DEFAULT_CHUNK_OVERLAP must be smaller than DEFAULT_CHUNK_SIZE")
        if self.is_production:
            # Production configuration validation: refuse insecure defaults.
            if self.JWT_SECRET_KEY.startswith("dev-only") or len(self.JWT_SECRET_KEY) < 32:
                raise ValueError("Set a strong JWT_SECRET_KEY (>= 32 chars) in production")
            if not self.COOKIE_SECURE:
                raise ValueError("COOKIE_SECURE must be true in production")
            if any(o == "*" or o.startswith("http://") for o in self.cors_origins_list):
                raise ValueError("CORS_ORIGINS must list explicit https:// origins in production")
            if not self.FRONTEND_URL.startswith("https://"):
                raise ValueError("FRONTEND_URL must be an https:// URL in production")
            if self.COOKIE_SAMESITE == "none" and not self.COOKIE_SECURE:
                raise ValueError("COOKIE_SAMESITE=none requires COOKIE_SECURE=true")
        return self

    @property
    def api_docs_enabled(self) -> bool:
        return self.ENABLE_API_DOCS if self.ENABLE_API_DOCS is not None else not self.is_production


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
