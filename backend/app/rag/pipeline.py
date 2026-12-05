"""RAGPipeline — explicit, inspectable orchestration of the query pipeline.

Stages (each recorded in a real execution trace with timings):
  access -> rewrite -> embedding -> vector_search / keyword_search -> fusion ->
  threshold -> rerank -> context -> prompt -> llm -> citations
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from collections import OrderedDict
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.config import settings
from app.core.exceptions import NotFoundError, ValidationAppError
from app.rag.citations import CitationService
from app.rag.context_builder import BuiltContext, ContextBuilder
from app.rag.embeddings import embedding_service
from app.rag.llm import LLMError, llm_service
from app.rag.prompt_builder import INSUFFICIENT_CONTEXT_ANSWER, PromptBuilder
from app.rag.retrievers import HybridRetriever, RetrievalResult, RetrievalScope
from app.utils.common import to_object_id, utcnow

logger = logging.getLogger("contextiq.pipeline")


@dataclass
class RAGConfig:
    knowledge_base_id: str
    top_k: int = settings.DEFAULT_TOP_K
    threshold: float | None = settings.DEFAULT_SIMILARITY_THRESHOLD
    mode: str = "hybrid"
    rerank: bool = False
    temperature: float = 0.2
    max_tokens: int = settings.MAX_OUTPUT_TOKENS
    model: str | None = None
    system_prompt: str | None = None
    document_ids: list[str] | None = None
    rewrite: bool = True
    experiment_id: str | None = None

    def cache_key(self) -> tuple:
        return (self.knowledge_base_id, self.top_k, self.threshold, self.mode, self.rerank,
                self.temperature, self.max_tokens, self.model, self.system_prompt,
                tuple(self.document_ids or []), self.experiment_id)


class Trace:
    def __init__(self):
        self.stages: list[dict] = []

    def add(self, key: str, label: str, *, status: str = "completed",
            duration_ms: float | None = None, input: Any = None, output: Any = None,
            error: str | None = None) -> None:
        self.stages.append({"key": key, "label": label, "status": status,
                            "duration_ms": round(duration_ms, 2) if duration_ms is not None
                            else None, "input": input, "output": output, "error": error})


@dataclass
class PreparedQuery:
    question: str
    search_query: str
    scope: RetrievalScope
    retrieval: RetrievalResult
    context: BuiltContext
    messages: list[dict]
    trace: Trace
    kb: dict
    prep_ms: float

    @property
    def has_context(self) -> bool:
        return bool(self.context.sources)


class _ResponseCache:
    """Bounded LRU cache with expiry for identical standalone questions (per user).
    Keys include the knowledge base index_version, so document changes invalidate it."""

    def __init__(self, size: int, ttl_seconds: float):
        self.size, self.ttl = size, ttl_seconds
        self._data: OrderedDict[str, tuple[float, dict]] = OrderedDict()

    def get(self, key: str) -> dict | None:
        item = self._data.get(key)
        if item and time.monotonic() - item[0] < self.ttl:
            self._data.move_to_end(key)
            return item[1]
        self._data.pop(key, None)
        return None

    def put(self, key: str, value: dict) -> None:
        self._data[key] = (time.monotonic(), value)
        self._data.move_to_end(key)
        while len(self._data) > self.size:
            self._data.popitem(last=False)

    def clear(self) -> None:
        self._data.clear()


response_cache = _ResponseCache(settings.RESPONSE_CACHE_SIZE, settings.RESPONSE_CACHE_TTL_SECONDS)


def _avg(vals: list[float | None]) -> float | None:
    v = [x for x in vals if x is not None]
    return round(sum(v) / len(v), 6) if v else None


class RAGPipeline:
    def __init__(self, db: AsyncDatabase):
        self.db = db
        self.retriever = HybridRetriever(db)
        self.citations = CitationService()

    # ---------------- stage: access ----------------
    async def resolve_scope(self, user: dict, config: RAGConfig) -> tuple[RetrievalScope, dict]:
        kb = await self.db.knowledge_bases.find_one(
            {"_id": to_object_id(config.knowledge_base_id, "Knowledge base"),
             "user_id": user["_id"]})
        if not kb:
            raise NotFoundError("Knowledge base not found")
        scope = RetrievalScope(user_id=str(user["_id"]), knowledge_base_id=str(kb["_id"]),
                               document_ids=config.document_ids or None,
                               index_version=int(kb.get("index_version", 0)))
        if config.experiment_id:
            exp = await self.db.index_experiments.find_one(
                {"_id": to_object_id(config.experiment_id, "Experiment"),
                 "user_id": user["_id"], "knowledge_base_id": kb["_id"]})
            if not exp:
                raise NotFoundError("Experiment index not found")
            if exp.get("status") != "ready":
                raise ValidationAppError("This experiment index is not ready yet")
            scope.collection = exp["collection"]
            scope.chunk_collection = "experiment_chunks"
            scope.experiment_id = str(exp["_id"])
            scope.index_version = 0
        return scope, kb

    # ---------------- stage: rewrite ----------------
    async def rewrite_query(self, question: str, history: list[dict], trace: Trace) -> str:
        if not history or not llm_service.configured:
            trace.add("rewrite", "Query rewriting", status="skipped", input=question,
                      output=question if not history else "Groq not configured")
            return question
        t = time.perf_counter()
        try:
            res = await llm_service.chat(PromptBuilder.build_rewrite(question, history),
                                         model=settings.GROQ_REWRITE_MODEL
                                         if settings.GROQ_REWRITE_MODEL in
                                         settings.model_allowlist else None,
                                         temperature=0.0, max_tokens=300)
            rewritten = res.text.strip().strip('"').splitlines()[0][:500] if res.text else ""
            rewritten = rewritten or question
            trace.add("rewrite", "Query rewriting", duration_ms=(time.perf_counter() - t) * 1000,
                      input=question, output=rewritten)
            return rewritten
        except LLMError as exc:
            # Rewriting is an optimisation: fall back to the original question.
            trace.add("rewrite", "Query rewriting", status="failed",
                      duration_ms=(time.perf_counter() - t) * 1000, input=question,
                      output=question, error=exc.message)
            return question

    @staticmethod
    def add_retrieval_stages(trace: Trace, retrieval: RetrievalResult, config: RAGConfig,
                             search_query: str) -> None:
        tm = retrieval.timings_ms
        trace.add("embedding", "Query embedding", duration_ms=tm.get("query_embedding_ms"),
                  input=search_query, output={"model": embedding_service.short_name,
                                              "dimension": int(retrieval.query_embedding.shape[0])
                                              if retrieval.query_embedding is not None else None})
        trace.add("vector_search", "Vector search (cosine)",
                  status="completed" if "vector_search_ms" in tm else "skipped",
                  duration_ms=tm.get("vector_search_ms"))
        trace.add("keyword_search", "Keyword search (BM25)",
                  status="completed" if "keyword_search_ms" in tm else "skipped",
                  duration_ms=tm.get("keyword_search_ms"))
        trace.add("fusion", "Reciprocal Rank Fusion",
                  status="completed" if "fusion_ms" in tm else "skipped",
                  duration_ms=tm.get("fusion_ms"))
        trace.add("threshold", "Relevance threshold",
                  status="completed" if config.threshold is not None and config.mode != "keyword"
                  else "skipped",
                  output={"threshold": config.threshold,
                          "candidates": retrieval.candidates_considered,
                          "removed": retrieval.filtered_by_threshold})
        trace.add("rerank", "Cross-encoder reranking",
                  status="completed" if config.rerank and "rerank_ms" in tm else "skipped",
                  duration_ms=tm.get("rerank_ms"))
        trace.add("retrieval", "Retrieved chunks", output=[
            {"rank": c.rank, "file_name": c.file_name, "page_number": c.page_number,
             "similarity": c.similarity, "bm25_score": c.bm25_score, "rrf_score": c.rrf_score,
             "rerank_score": c.rerank_score, "preview": c.text[:160]}
            for c in retrieval.chunks])

    # ---------------- stages: retrieval .. prompt ----------------
    async def prepare(self, user: dict, question: str, config: RAGConfig,
                      history: list[dict] | None = None) -> PreparedQuery:
        t0 = time.perf_counter()
        trace = Trace()
        trace.add("query", "User query", status="completed", input=None, output=question)
        t = time.perf_counter()
        scope, kb = await self.resolve_scope(user, config)
        trace.add("access", "Access validation", duration_ms=(time.perf_counter() - t) * 1000,
                  output={"knowledge_base": kb["name"], "owner_verified": True,
                          "index": "experiment" if config.experiment_id else "default"})

        search_query = question
        if config.rewrite and history:
            search_query = await self.rewrite_query(question, history, trace)
        else:
            trace.add("rewrite", "Query rewriting", status="skipped", input=question,
                      output=question)

        retrieval = await self.retriever.retrieve(
            search_query, scope, mode=config.mode, top_k=config.top_k,
            threshold=config.threshold, rerank=config.rerank)
        self.add_retrieval_stages(trace, retrieval, config, search_query)

        t = time.perf_counter()
        context = ContextBuilder(settings.MAX_CONTEXT_TOKENS).build(retrieval.chunks)
        trace.add("context", "Context building", duration_ms=(time.perf_counter() - t) * 1000,
                  output={"sources": len(context.sources),
                          "tokens_estimate": context.tokens_estimate,
                          "budget": settings.MAX_CONTEXT_TOKENS,
                          "dropped_chunks": context.dropped_chunks})

        t = time.perf_counter()
        builder = PromptBuilder(config.system_prompt)
        messages = builder.build(question, context, history)
        trace.add("prompt", "Grounded prompt", duration_ms=(time.perf_counter() - t) * 1000,
                  output={"messages": len(messages),
                          "history_messages": len(history or [])})
        return PreparedQuery(question=question, search_query=search_query, scope=scope,
                             retrieval=retrieval, context=context, messages=messages,
                             trace=trace, kb=kb, prep_ms=(time.perf_counter() - t0) * 1000)

    # ---------------- result assembly ----------------
    def _finalise(self, prepared: PreparedQuery, answer: str, *, model: str | None,
                  generation_ms: float, usage: dict, llm_called: bool,
                  fallback_used: bool = False) -> dict:
        t = time.perf_counter()
        report = self.citations.validate(answer, prepared.context)
        prepared.trace.add("citations", "Citation validation",
                           duration_ms=(time.perf_counter() - t) * 1000,
                           output={"cited": report.cited_labels,
                                   "invalid_removed": report.invalid_labels})
        insufficient = INSUFFICIENT_CONTEXT_ANSWER.lower() in report.answer.lower()
        sims = [c.similarity for c in prepared.retrieval.chunks]
        return {
            "answer": report.answer,
            "grounded": llm_called and prepared.has_context and not insufficient,
            "insufficient_context": insufficient or not prepared.has_context,
            "llm_called": llm_called,
            "model": model,
            "fallback_used": fallback_used,
            "sources": self.citations.sources_payload(prepared.context, report.cited_labels),
            "citations": {"cited": report.cited_labels, "invalid_removed": report.invalid_labels,
                          "validity": report.validity},
            "original_query": prepared.question,
            "rewritten_query": prepared.search_query if prepared.search_query !=
            prepared.question else None,
            "retrieval": {
                "mode": prepared.retrieval.mode,
                "chunk_count": len(prepared.retrieval.chunks),
                "candidates_considered": prepared.retrieval.candidates_considered,
                "filtered_by_threshold": prepared.retrieval.filtered_by_threshold,
                "avg_similarity": _avg(sims),
                "top_similarity": max([s for s in sims if s is not None], default=None),
                "timings_ms": {k: round(v, 2) for k, v in prepared.retrieval.timings_ms.items()},
            },
            "context": {"text": prepared.context.text,
                        "tokens_estimate": prepared.context.tokens_estimate},
            "timings_ms": {"retrieval": round(prepared.retrieval.timings_ms.get(
                "retrieval_total_ms", 0.0), 2),
                "preparation": round(prepared.prep_ms, 2),
                "generation": round(generation_ms, 2),
                "total": round(prepared.prep_ms + generation_ms, 2)},
            "usage": usage,
            "usage_source": "provider" if usage else None,
            "trace": prepared.trace.stages,
        }

    def _no_context_result(self, prepared: PreparedQuery) -> dict:
        prepared.trace.add("llm", "Groq LLM generation", status="skipped",
                           output="No passage met the relevance threshold — LLM not called.")
        return self._finalise(prepared, INSUFFICIENT_CONTEXT_ANSWER, model=None,
                              generation_ms=0.0, usage={}, llm_called=False)

    # ---------------- full (non-streaming) answer ----------------
    async def answer(self, user: dict, question: str, config: RAGConfig,
                     history: list[dict] | None = None, use_cache: bool = True) -> dict:
        cache_key = None
        if use_cache and not history:
            kb = await self.db.knowledge_bases.find_one(
                {"_id": to_object_id(config.knowledge_base_id, "Knowledge base"),
                 "user_id": user["_id"]}, {"index_version": 1})
            if kb:
                raw = json.dumps([str(user["_id"]), kb.get("index_version", 0),
                                  question.strip().lower(), config.cache_key()], default=str)
                cache_key = hashlib.sha256(raw.encode()).hexdigest()
                hit = response_cache.get(cache_key)
                if hit:
                    return {**hit, "cached": True}

        prepared = await self.prepare(user, question, config, history)
        if not prepared.has_context:
            return self._no_context_result(prepared)
        t = time.perf_counter()
        try:
            res = await llm_service.chat(prepared.messages, model=config.model,
                                         temperature=config.temperature,
                                         max_tokens=config.max_tokens)
        except LLMError as exc:
            prepared.trace.add("llm", "Groq LLM generation", status="failed",
                               duration_ms=(time.perf_counter() - t) * 1000, error=exc.message)
            exc.details = {"trace": prepared.trace.stages,
                           "sources": self.citations.sources_payload(prepared.context, [])}
            raise
        prepared.trace.add("llm", "Groq LLM generation", duration_ms=res.latency_ms,
                           output={"model": res.model, "usage": res.usage,
                                   "fallback_used": res.fallback_used})
        result = self._finalise(prepared, res.text, model=res.model, generation_ms=res.latency_ms,
                                usage=res.usage, llm_called=True, fallback_used=res.fallback_used)
        result["cached"] = False
        if cache_key:
            response_cache.put(cache_key, result)
        return result

    # ---------------- streaming answer ----------------
    async def stream(self, prepared: PreparedQuery, config: RAGConfig,
                     is_cancelled=None) -> AsyncIterator[dict]:
        if not prepared.has_context:
            result = self._no_context_result(prepared)
            yield {"event": "token", "data": {"text": result["answer"]}}
            yield {"event": "final", "data": result}
            return
        t = time.perf_counter()
        parts: list[str] = []
        model = None
        usage: dict = {}
        fallback = False
        stopped = False
        async for ev in llm_service.stream(prepared.messages, model=config.model,
                                           temperature=config.temperature,
                                           max_tokens=config.max_tokens):
            if ev["type"] == "start":
                model, fallback = ev["model"], ev["fallback_used"]
                yield {"event": "model", "data": {"model": model, "fallback_used": fallback}}
            elif ev["type"] == "token":
                parts.append(ev["text"])
                yield {"event": "token", "data": {"text": ev["text"]}}
                if is_cancelled and await is_cancelled():
                    stopped = True
                    break
            elif ev["type"] == "end":
                usage = ev.get("usage") or {}
        gen_ms = (time.perf_counter() - t) * 1000
        prepared.trace.add("llm", "Groq LLM generation", duration_ms=gen_ms,
                           status="stopped" if stopped else "completed",
                           output={"model": model, "usage": usage, "fallback_used": fallback})
        result = self._finalise(prepared, "".join(parts), model=model, generation_ms=gen_ms,
                                usage=usage, llm_called=True, fallback_used=fallback)
        result["stopped"] = stopped
        yield {"event": "final", "data": result}

    # ---------------- comparison: LLM with vs without RAG ----------------
    async def answer_without_rag(self, question: str, config: RAGConfig) -> dict:
        res = await llm_service.chat(PromptBuilder.build_without_rag(question),
                                     model=config.model, temperature=config.temperature,
                                     max_tokens=config.max_tokens)
        return {"answer": res.text, "model": res.model, "grounded": False,
                "label": "Ungrounded — generated from the model's general knowledge without "
                         "your documents. It may contain unsupported or outdated information.",
                "timings_ms": {"generation": round(res.latency_ms, 2)}, "usage": res.usage,
                "fallback_used": res.fallback_used}


async def log_query(db: AsyncDatabase, user: dict, *, source: str, config: RAGConfig,
                    question: str, result: dict | None = None, status: str = "success",
                    error_code: str | None = None, conversation_id: ObjectId | None = None,
                    message_id: ObjectId | None = None, latency_ms: float | None = None,
                    trace: list | None = None) -> None:
    """Analytics record of a real query execution (never fabricated)."""
    r = result or {}
    retrieval = r.get("retrieval", {})
    prefs = await db.user_settings.find_one({"user_id": user["_id"]}, {"privacy": 1})
    if (prefs or {}).get("privacy", {}).get("store_query_text_in_analytics") is False:
        question = ""  # user opted out of storing query text
    doc_ids = list({s["document_id"] for s in r.get("sources", []) if s.get("document_id")})
    await db.query_logs.insert_one({
        "user_id": user["_id"],
        "knowledge_base_id": ObjectId(config.knowledge_base_id)
        if ObjectId.is_valid(config.knowledge_base_id) else None,
        "conversation_id": conversation_id, "message_id": message_id, "source": source,
        "question": question[:1000] or None, "rewritten_query": r.get("rewritten_query"),
        "mode": config.mode, "top_k": config.top_k, "threshold": config.threshold,
        "rerank": config.rerank, "model": r.get("model"),
        "llm_called": r.get("llm_called", False),
        "retrieved_count": retrieval.get("chunk_count", 0),
        "avg_similarity": retrieval.get("avg_similarity"),
        "top_similarity": retrieval.get("top_similarity"),
        "retrieval_ms": r.get("timings_ms", {}).get("retrieval",
                                                    retrieval.get("timings_ms", {}).get(
                                                        "retrieval_total_ms")),
        "generation_ms": r.get("timings_ms", {}).get("generation") if r.get("llm_called")
        else None,
        "total_ms": latency_ms if latency_ms is not None else r.get("timings_ms", {}).get("total"),
        "usage": r.get("usage") or {},
        "document_ids": [ObjectId(d) for d in doc_ids if ObjectId.is_valid(d)],
        "insufficient_context": r.get("insufficient_context"),
        "status": status, "error_code": error_code,
        "trace": r.get("trace") or trace,
        "created_at": utcnow(),
    })


