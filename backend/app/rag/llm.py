"""LLMService — Groq Free Tier is the only external generation provider.

Free-tier safety:
  * models = configured allowlist ∩ models the Groq API reports (no hardcoded guesses)
  * HTTP 429 handled: Retry-After respected (bounded), then fall back to the next
    configured free model; never bypasses limits, never switches to a paid provider
  * bounded retries with exponential backoff for timeouts / connection errors
  * if every free model is exhausted -> clear "retry later" error, never a fake answer
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

from app.config import settings
from app.core.exceptions import AppError

logger = logging.getLogger("contextiq.llm")


class LLMError(AppError):
    status_code = 503
    code = "llm_unavailable"


@dataclass
class LLMResult:
    text: str
    model: str
    latency_ms: float
    usage: dict = field(default_factory=dict)  # actual provider-reported token usage
    attempts: int = 1
    fallback_used: bool = False
    finish_reason: str | None = None


def _usage_dict(usage) -> dict:
    if not usage:
        return {}
    return {k: getattr(usage, k, None) for k in ("prompt_tokens", "completion_tokens",
                                                 "total_tokens")
            if getattr(usage, k, None) is not None}


def _retry_after(exc) -> float | None:
    try:
        value = exc.response.headers.get("retry-after")
        return float(value) if value is not None else None
    except Exception:
        return None


REASONING_MODEL_PREFIXES = ("openai/gpt-oss",)


def model_kwargs(model: str) -> dict:
    """Extra request options for specific model families."""
    if model.startswith(REASONING_MODEL_PREFIXES):
        return {"reasoning_effort": settings.GROQ_REASONING_EFFORT}
    return {}


class LLMService:
    MODEL_CACHE_SECONDS = 600
    MAX_RETRY_AFTER_WAIT = 8.0  # longer waits -> try the next free model instead

    def __init__(self):
        self._client = None
        self._models: list[dict] | None = None
        self._models_at = 0.0

    @property
    def configured(self) -> bool:
        return settings.groq_configured

    @property
    def client(self):
        if not self.configured:
            raise LLMError("Groq API key is not configured on the server. Add GROQ_API_KEY to "
                           "backend/.env (free at console.groq.com) to enable AI answers.",
                           code="llm_not_configured")
        if self._client is None:
            from groq import AsyncGroq

            self._client = AsyncGroq(api_key=settings.GROQ_API_KEY,
                                     timeout=settings.GROQ_TIMEOUT_SECONDS, max_retries=0)
        return self._client

    # ---------------- models ----------------
    async def list_models(self, force: bool = False) -> list[dict]:
        allow = settings.model_allowlist
        if not self.configured:
            return [{"id": m, "available": False, "verified": False,
                     "default": m == settings.GROQ_MODEL} for m in allow]
        if self._models is not None and not force and \
                time.monotonic() - self._models_at < self.MODEL_CACHE_SECONDS:
            return self._models
        try:
            resp = await self.client.models.list()
            discovered = {m.id: m for m in resp.data if getattr(m, "active", True)}
            models = []
            for m in allow:
                info = discovered.get(m)
                models.append({
                    "id": m, "available": info is not None, "verified": True,
                    "default": m == settings.GROQ_MODEL,
                    "context_window": getattr(info, "context_window", None) if info else None,
                    "owned_by": getattr(info, "owned_by", None) if info else None,
                })
        except Exception as exc:
            logger.warning("Groq model discovery failed: %s", exc)
            models = [{"id": m, "available": True, "verified": False,
                       "default": m == settings.GROQ_MODEL} for m in allow]
        self._models, self._models_at = models, time.monotonic()
        return models

    async def model_chain(self, preferred: str | None) -> list[str]:
        _ = self.client  # raises a clear "not configured" error when no key is set
        models = await self.list_models()
        available = [m["id"] for m in models if m["available"]]
        if preferred and preferred not in settings.model_allowlist:
            raise LLMError(f"Model '{preferred}' is not in the configured free-model allowlist",
                           code="model_not_allowed", status_code=400)
        chain = [preferred] if preferred in available else []
        chain += [m for m in available if m not in chain]
        if not chain:
            raise LLMError("None of the configured free Groq models are currently available.",
                           code="no_models_available")
        return chain

    # ---------------- generation ----------------
    async def chat(self, messages: list[dict], *, model: str | None = None,
                   temperature: float = 0.2, max_tokens: int | None = None) -> LLMResult:
        from groq import (APIConnectionError, APITimeoutError, AuthenticationError,
                          BadRequestError, InternalServerError, NotFoundError,
                          PermissionDeniedError, RateLimitError)

        chain = await self.model_chain(model or settings.GROQ_MODEL)
        max_tokens = min(max_tokens or settings.MAX_OUTPUT_TOKENS, 4096)
        attempts = 0
        last_error = "unknown error"
        rate_limited = False
        for idx, mdl in enumerate(chain):
            for retry in range(settings.GROQ_MAX_RETRIES + 1):
                attempts += 1
                start = time.perf_counter()
                try:
                    resp = await self.client.chat.completions.create(
                        model=mdl, messages=messages, temperature=temperature,
                        max_tokens=max_tokens, **model_kwargs(mdl))
                    choice = resp.choices[0]
                    return LLMResult(text=choice.message.content or "", model=mdl,
                                     latency_ms=(time.perf_counter() - start) * 1000,
                                     usage=_usage_dict(resp.usage), attempts=attempts,
                                     fallback_used=idx > 0, finish_reason=choice.finish_reason)
                except AuthenticationError as exc:
                    raise LLMError("The Groq API key was rejected. Check GROQ_API_KEY.",
                                   code="llm_auth_failed") from exc
                except RateLimitError as exc:
                    rate_limited = True
                    wait = _retry_after(exc)
                    last_error = "rate limit reached"
                    if wait is not None and wait <= self.MAX_RETRY_AFTER_WAIT and \
                            retry < settings.GROQ_MAX_RETRIES:
                        await asyncio.sleep(wait)
                        continue
                    break  # move on to next free model
                except (NotFoundError, PermissionDeniedError) as exc:
                    last_error = f"model {mdl} unavailable"
                    logger.warning("Model %s unavailable: %s", mdl, exc)
                    break
                except BadRequestError as exc:
                    msg = str(exc).lower()
                    if "decommission" in msg or "model" in msg and "not" in msg:
                        last_error = f"model {mdl} unavailable"
                        break
                    raise LLMError("The request was rejected by Groq (it may exceed the "
                                   "model's context window).", code="llm_bad_request",
                                   status_code=400) from exc
                except (APITimeoutError, APIConnectionError, InternalServerError) as exc:
                    last_error = type(exc).__name__
                    if retry < settings.GROQ_MAX_RETRIES:
                        await asyncio.sleep(min(8.0, (2 ** retry) + random.random()))
                        continue
                    break
        if rate_limited:
            raise LLMError("All configured free Groq models have reached their rate limits. "
                           "Please wait a minute and try again.", code="llm_rate_limited",
                           status_code=429)
        raise LLMError(f"The AI provider is currently unavailable ({last_error}). "
                       "Please try again later.")

    async def stream(self, messages: list[dict], *, model: str | None = None,
                     temperature: float = 0.2, max_tokens: int | None = None
                     ) -> AsyncIterator[dict]:
        """Yields {"type":"start","model":..} then {"type":"token","text":..}... then
        {"type":"end","usage":..,"model":..}. Falls back to another free model only if
        nothing has been streamed yet."""
        from groq import (APIConnectionError, APITimeoutError, AuthenticationError,
                          InternalServerError, NotFoundError, PermissionDeniedError,
                          RateLimitError)

        chain = await self.model_chain(model or settings.GROQ_MODEL)
        max_tokens = min(max_tokens or settings.MAX_OUTPUT_TOKENS, 4096)
        rate_limited = False
        last_error = "unknown error"
        for idx, mdl in enumerate(chain):
            for retry in range(settings.GROQ_MAX_RETRIES + 1):
                started = False
                try:
                    stream = await self.client.chat.completions.create(
                        model=mdl, messages=messages, temperature=temperature,
                        max_tokens=max_tokens, stream=True, **model_kwargs(mdl))
                    usage: dict = {}
                    finish = None
                    yield {"type": "start", "model": mdl, "fallback_used": idx > 0}
                    started = True
                    async for chunk in stream:
                        if chunk.choices:
                            delta = chunk.choices[0].delta.content
                            if delta:
                                yield {"type": "token", "text": delta}
                            finish = chunk.choices[0].finish_reason or finish
                        xg = getattr(chunk, "x_groq", None)
                        if xg is not None and getattr(xg, "usage", None):
                            usage = _usage_dict(xg.usage)
                        elif getattr(chunk, "usage", None):
                            usage = _usage_dict(chunk.usage)
                    yield {"type": "end", "usage": usage, "model": mdl, "finish_reason": finish}
                    return
                except AuthenticationError as exc:
                    raise LLMError("The Groq API key was rejected. Check GROQ_API_KEY.",
                                   code="llm_auth_failed") from exc
                except RateLimitError as exc:
                    if started:
                        raise LLMError("Rate limit reached mid-response. Please retry shortly.",
                                       code="llm_rate_limited", status_code=429) from exc
                    rate_limited = True
                    wait = _retry_after(exc)
                    if wait is not None and wait <= self.MAX_RETRY_AFTER_WAIT and \
                            retry < settings.GROQ_MAX_RETRIES:
                        await asyncio.sleep(wait)
                        continue
                    break
                except (NotFoundError, PermissionDeniedError):
                    if started:
                        raise
                    last_error = f"model {mdl} unavailable"
                    break
                except (APITimeoutError, APIConnectionError, InternalServerError) as exc:
                    if started:
                        raise LLMError("The AI provider connection was interrupted.") from exc
                    last_error = type(exc).__name__
                    if retry < settings.GROQ_MAX_RETRIES:
                        await asyncio.sleep(min(8.0, (2 ** retry) + random.random()))
                        continue
                    break
        if rate_limited:
            raise LLMError("All configured free Groq models have reached their rate limits. "
                           "Please wait a minute and try again.", code="llm_rate_limited",
                           status_code=429)
        raise LLMError(f"The AI provider is currently unavailable ({last_error}). "
                       "Please try again later.")


llm_service = LLMService()
