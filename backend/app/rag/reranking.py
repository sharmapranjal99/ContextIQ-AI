"""RerankingService — optional local cross-encoder reranking (ONNX Runtime, CPU).

A bi-encoder (the embedding model) encodes query and chunk separately; a
cross-encoder reads the (query, chunk) pair together and scores relevance more
precisely, at higher cost. Only a small, capped candidate pool is reranked, the
model is loaded on first use only, inference is serialised, and the model is
released again after a period of inactivity, so reranking never permanently
increases the server's memory footprint.
"""
from __future__ import annotations

import asyncio
import gc
import logging
import threading

from app.config import settings

logger = logging.getLogger("contextiq.rerank")


class RerankingService:
    def __init__(self, model_name: str | None = None):
        self.model_name = model_name or settings.RERANKER_MODEL
        self._model = None
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _get_model(self):
        if self._model is None:
            with self._lock:
                if self._model is None:
                    from app.rag.onnx_models import MiniLMCrossEncoder

                    logger.info("Loading reranker %s (ONNX Runtime, CPU) ...", self.model_name)
                    self._model = MiniLMCrossEncoder(self.model_name)
        return self._model

    def _schedule_unload(self) -> None:
        delay = settings.RERANKER_IDLE_UNLOAD_SECONDS
        if delay <= 0:
            return
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(delay, self.unload)
            self._timer.daemon = True
            self._timer.start()

    def unload(self) -> None:
        with self._lock:
            if self._model is not None:
                self._model = None
                logger.info("Reranker unloaded after inactivity")
            self._timer = None
        gc.collect()

    def rerank(self, query: str, chunks: list) -> list:
        if not chunks:
            return chunks
        chunks = chunks[: settings.RERANK_MAX_CANDIDATES]
        scores = self._get_model()(query, [c.text for c in chunks])
        self._schedule_unload()
        for c, s in zip(chunks, scores):
            c.rerank_score = float(s)
        return sorted(chunks, key=lambda c: c.rerank_score, reverse=True)

    async def arerank(self, query: str, chunks: list) -> list:
        return await asyncio.to_thread(self.rerank, query, chunks)


reranking_service = RerankingService()
