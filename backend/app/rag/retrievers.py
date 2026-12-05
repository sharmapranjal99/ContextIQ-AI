"""Retrievers: SemanticRetriever (cosine), KeywordRetriever (BM25), HybridRetriever (RRF).

Scores are kept separate and never mixed up:
  * similarity  — cosine similarity of query/chunk embeddings, range [-1, 1]
  * bm25_score  — unbounded BM25 relevance (only comparable within one query)
  * rrf_score   — Reciprocal Rank Fusion score, sum of 1/(k + rank) over lists
"""
from __future__ import annotations

import re
import threading
import time
from collections import OrderedDict
from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np
from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.config import settings
from app.rag.embeddings import EmbeddingService, embedding_service
from app.rag.vector_store import MAIN_COLLECTION, VectorStoreService, vector_store

RRF_K = 60

_STOPWORDS = set("""a an and are as at be but by for from has have he her his i if in into is it
its me my no not of on or our she so than that the their them then there these they this to
too us was we were what when where which who why will with you your do does did can could
would should about above after again all also am any because been before being below between
both during each few further here how just more most other over own same some such only very
s t""".split())
_TOKEN = re.compile(r"[a-z0-9]+")


def tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in _STOPWORDS and len(t) > 1]


class BM25:
    """Okapi BM25, implemented from scratch over a compact inverted index.

    score(q, d) = Σ_t IDF(t) · tf(t,d)·(k1+1) / (tf(t,d) + k1·(1 − b + b·|d|/avgdl))
    IDF(t)      = ln(1 + (N − n_t + 0.5) / (n_t + 0.5))   (Lucene variant, never negative)
    k1 controls term-frequency saturation; b controls document-length normalisation.

    Memory: only term postings (doc indices + term frequencies) are kept, never the text.
    """

    def __init__(self, corpus: list[list[str]] | None = None, k1: float = 1.5, b: float = 0.75):
        self.k1, self.b = k1, b
        self._postings: dict[str, tuple[list[int], list[int]]] = {}
        self._lengths: list[int] = []
        for doc in corpus or []:
            self.add(doc)
        self.finalize()

    def add(self, tokens: list[str]) -> None:
        idx = len(self._lengths)
        self._lengths.append(len(tokens))
        counts: dict[str, int] = {}
        for t in tokens:
            counts[t] = counts.get(t, 0) + 1
        for t, n in counts.items():
            docs, tfs = self._postings.setdefault(t, ([], []))
            docs.append(idx)
            tfs.append(n)

    def finalize(self) -> None:
        self.N = len(self._lengths)
        self.doc_len = np.asarray(self._lengths, dtype=np.float32)
        self.avgdl = float(self.doc_len.mean()) if self.N else 0.0
        # freeze postings into compact NumPy arrays
        self.postings = {t: (np.asarray(d, dtype=np.int32), np.asarray(f, dtype=np.float32))
                         for t, (d, f) in self._postings.items()}
        self.idf = {t: float(np.log(1 + (self.N - len(d) + 0.5) / (len(d) + 0.5)))
                    for t, (d, _) in self.postings.items()}
        self._postings, self._lengths = {}, []

    def get_scores(self, query: list[str]) -> np.ndarray:
        scores = np.zeros(self.N, dtype=np.float32)
        if not self.N or self.avgdl == 0:
            return scores
        for t in set(query):
            if t not in self.postings:
                continue
            docs, tf = self.postings[t]
            norm = self.k1 * (1 - self.b + self.b * self.doc_len[docs] / self.avgdl)
            scores[docs] += self.idf[t] * tf * (self.k1 + 1) / (tf + norm)
        return scores


@dataclass
class RetrievalScope:
    user_id: str
    knowledge_base_id: str
    document_ids: list[str] | None = None
    collection: str = MAIN_COLLECTION          # Chroma collection
    chunk_collection: str = "document_chunks"  # Mongo collection holding chunk texts
    experiment_id: str | None = None
    index_version: int = 0                     # bumps whenever the KB index changes

    def chroma_where(self) -> dict:
        return VectorStoreService.scope_filter(self.user_id, self.knowledge_base_id,
                                               self.document_ids)

    def mongo_filter(self) -> dict:
        f: dict[str, Any] = {"user_id": ObjectId(self.user_id),
                             "knowledge_base_id": ObjectId(self.knowledge_base_id)}
        if self.experiment_id:
            f["experiment_id"] = ObjectId(self.experiment_id)
        if self.document_ids:
            f["document_id"] = {"$in": [ObjectId(d) for d in self.document_ids]}
        return f


@dataclass
class RetrievedChunk:
    chunk_id: str
    text: str
    document_id: str
    file_name: str
    page_number: int | None
    chunk_index: int
    similarity: float | None = None
    bm25_score: float | None = None
    rrf_score: float | None = None
    rerank_score: float | None = None
    semantic_rank: int | None = None
    keyword_rank: int | None = None
    rank: int = 0

    def to_dict(self) -> dict:
        d = asdict(self)
        for k in ("similarity", "bm25_score", "rrf_score", "rerank_score"):
            if d[k] is not None:
                d[k] = round(float(d[k]), 6)
        return d


@dataclass
class RetrievalResult:
    chunks: list[RetrievedChunk]
    mode: str
    timings_ms: dict[str, float] = field(default_factory=dict)
    candidates_considered: int = 0
    filtered_by_threshold: int = 0
    query_embedding: np.ndarray | None = None


def _from_meta(cid: str, text: str, meta: dict) -> RetrievedChunk:
    page = meta.get("page_number")
    return RetrievedChunk(
        chunk_id=cid, text=text, document_id=str(meta.get("document_id", "")),
        file_name=str(meta.get("file_name", "")),
        page_number=int(page) if isinstance(page, (int, float)) and page >= 1 else None,
        chunk_index=int(meta.get("chunk_index", 0)))


class SemanticRetriever:
    def __init__(self, embedder: EmbeddingService = embedding_service,
                 store: VectorStoreService = vector_store):
        self.embedder = embedder
        self.store = store

    async def retrieve(self, query_vec: np.ndarray, scope: RetrievalScope,
                       n: int) -> list[RetrievedChunk]:
        hits = await self.store.aquery(query_vec, scope.chroma_where(), n, scope.collection)
        out = []
        for rank, h in enumerate(hits, start=1):
            c = _from_meta(h.chunk_id, h.text, h.metadata)
            c.similarity = h.similarity
            c.semantic_rank = rank
            out.append(c)
        return out


class _BM25Cache:
    """Small LRU + TTL cache of BM25 indexes keyed by (scope, index_version).
    Any change to a knowledge base bumps index_version, so stale entries are never used."""

    def __init__(self, size: int, ttl_seconds: float = 900):
        self.size, self.ttl = size, ttl_seconds
        self._data: OrderedDict[tuple, tuple[float, BM25, list[str]]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            item = self._data.get(key)
            if item and time.monotonic() - item[0] < self.ttl:
                self._data.move_to_end(key)
                return item[1], item[2]
            self._data.pop(key, None)
        return None

    def put(self, key, bm25: BM25, chunk_ids: list[str]):
        with self._lock:
            self._data[key] = (time.monotonic(), bm25, chunk_ids)
            self._data.move_to_end(key)
            while len(self._data) > self.size:
                self._data.popitem(last=False)

    def clear(self):
        with self._lock:
            self._data.clear()


bm25_cache = _BM25Cache(settings.BM25_CACHE_SIZE)


class KeywordRetriever:
    def __init__(self, db: AsyncDatabase):
        self.db = db

    async def _index(self, scope: RetrievalScope):
        key = (scope.chunk_collection, scope.user_id, scope.knowledge_base_id,
               scope.experiment_id, tuple(sorted(scope.document_ids or [])), scope.index_version)
        cached = bm25_cache.get(key)
        if cached:
            return cached
        bm25, ids = BM25(), []
        # Stream chunk texts from MongoDB; only token statistics are retained.
        async for r in self.db[scope.chunk_collection].find(
                scope.mongo_filter(), {"chunk_id": 1, "text": 1, "_id": 0}).batch_size(500):
            bm25.add(tokenize(r["text"]))
            ids.append(r["chunk_id"])
        if not ids:
            return None
        bm25.finalize()
        bm25_cache.put(key, bm25, ids)
        return bm25, ids

    async def retrieve(self, query: str, scope: RetrievalScope, n: int) -> list[RetrievedChunk]:
        q_tokens = tokenize(query)
        if not q_tokens:
            return []
        idx = await self._index(scope)
        if idx is None:
            return []
        bm25, ids = idx
        scores = bm25.get_scores(q_tokens)
        order = [int(i) for i in np.argsort(-scores)[:n] if scores[i] > 0]  # >0: a term matched
        if not order:
            return []
        # Fetch text/metadata only for the winning chunks.
        rows = {r["chunk_id"]: r async for r in self.db[scope.chunk_collection].find(
            {**scope.mongo_filter(), "chunk_id": {"$in": [ids[i] for i in order]}},
            {"chunk_id": 1, "text": 1, "document_id": 1, "file_name": 1, "page_number": 1,
             "chunk_index": 1})}
        out = []
        for i in order:
            r = rows.get(ids[i])
            if r is None:
                continue
            out.append(RetrievedChunk(
                chunk_id=r["chunk_id"], text=r["text"], document_id=str(r["document_id"]),
                file_name=r.get("file_name", ""), page_number=r.get("page_number"),
                chunk_index=r.get("chunk_index", 0), bm25_score=float(scores[i]),
                keyword_rank=len(out) + 1))
        return out


def reciprocal_rank_fusion(lists: list[list[RetrievedChunk]], k: int = RRF_K
                           ) -> list[RetrievedChunk]:
    """RRF: score(d) = Σ_lists 1 / (k + rank_in_list(d)). Robust to incomparable scales."""
    merged: dict[str, RetrievedChunk] = {}
    scores: dict[str, float] = {}
    for lst in lists:
        for rank, c in enumerate(lst, start=1):
            scores[c.chunk_id] = scores.get(c.chunk_id, 0.0) + 1.0 / (k + rank)
            if c.chunk_id in merged:
                m = merged[c.chunk_id]
                m.similarity = m.similarity if m.similarity is not None else c.similarity
                m.bm25_score = m.bm25_score if m.bm25_score is not None else c.bm25_score
                m.semantic_rank = m.semantic_rank or c.semantic_rank
                m.keyword_rank = m.keyword_rank or c.keyword_rank
            else:
                merged[c.chunk_id] = RetrievedChunk(**asdict(c))
    for cid, s in scores.items():
        merged[cid].rrf_score = s
    return sorted(merged.values(), key=lambda c: c.rrf_score or 0.0, reverse=True)


class HybridRetriever:
    """Orchestrates semantic / keyword / hybrid retrieval with optional reranking."""

    def __init__(self, db: AsyncDatabase, embedder: EmbeddingService = embedding_service,
                 store: VectorStoreService = vector_store):
        self.embedder = embedder
        self.store = store
        self.semantic = SemanticRetriever(embedder, store)
        self.keyword = KeywordRetriever(db)

    async def retrieve(self, query: str, scope: RetrievalScope, *, mode: str = "hybrid",
                       top_k: int = 5, threshold: float | None = None, rerank: bool = False
                       ) -> RetrievalResult:
        timings: dict[str, float] = {}
        pool = max(top_k * 4, 20) if (mode == "hybrid" or rerank) else top_k
        if rerank:
            pool = max(top_k, min(pool, settings.RERANK_MAX_CANDIDATES))

        t = time.perf_counter()
        qvec = await self.embedder.aembed_query(query)
        timings["query_embedding_ms"] = (time.perf_counter() - t) * 1000

        sem: list[RetrievedChunk] = []
        kw: list[RetrievedChunk] = []
        if mode in ("semantic", "hybrid"):
            t = time.perf_counter()
            sem = await self.semantic.retrieve(qvec, scope, pool)
            timings["vector_search_ms"] = (time.perf_counter() - t) * 1000
        if mode in ("keyword", "hybrid"):
            t = time.perf_counter()
            kw = await self.keyword.retrieve(query, scope, pool)
            timings["keyword_search_ms"] = (time.perf_counter() - t) * 1000

        if mode == "hybrid":
            t = time.perf_counter()
            candidates = reciprocal_rank_fusion([sem, kw])
            timings["fusion_ms"] = (time.perf_counter() - t) * 1000
        elif mode == "keyword":
            candidates = kw
        else:
            candidates = sem

        # Fill in cosine similarity for keyword-only hits so every result is comparable.
        missing = [c.chunk_id for c in candidates if c.similarity is None]
        if missing:
            embs = await self.store.aget_embeddings(missing, scope.chroma_where(),
                                                    scope.collection)
            for c in candidates:
                if c.similarity is None and c.chunk_id in embs:
                    c.similarity = float(np.dot(qvec, embs[c.chunk_id]))

        considered = len(candidates)
        filtered = 0
        if threshold is not None and mode != "keyword":
            kept = [c for c in candidates
                    if c.similarity is not None and c.similarity >= threshold]
            filtered = len(candidates) - len(kept)
            candidates = kept

        if rerank and candidates:
            from app.rag.reranking import reranking_service

            t = time.perf_counter()
            candidates = await reranking_service.arerank(query, candidates)
            timings["rerank_ms"] = (time.perf_counter() - t) * 1000

        final = candidates[:top_k]
        for i, c in enumerate(final, start=1):
            c.rank = i
        timings["retrieval_total_ms"] = sum(timings.values())
        return RetrievalResult(chunks=final, mode=mode, timings_ms=timings,
                               candidates_considered=considered, filtered_by_threshold=filtered,
                               query_embedding=qvec)
