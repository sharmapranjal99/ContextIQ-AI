"""EmbeddingService — local CPU embeddings (all-MiniLM-L6-v2 via ONNX Runtime).

The model is loaded lazily on first use and shared process-wide. Embeddings are
L2-normalised, so the dot product of two vectors equals their cosine similarity.
"""
from __future__ import annotations

import asyncio
import logging
import threading
import time

import numpy as np

from app.config import settings

logger = logging.getLogger("contextiq.embeddings")

DIMENSION = 384


class EmbeddingService:
    def __init__(self, model_name: str | None = None, batch_size: int | None = None):
        self.model_name = model_name or settings.EMBEDDING_MODEL
        self.batch_size = batch_size or settings.EMBEDDING_BATCH_SIZE
        self._model = None
        self._lock = threading.Lock()
        self.load_seconds: float | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _get_model(self):
        if self._model is None:
            with self._lock:
                if self._model is None:
                    from app.rag.onnx_models import MiniLMEmbedder

                    start = time.perf_counter()
                    logger.info("Loading %s (ONNX Runtime, CPU) ...", self.short_name)
                    self._model = MiniLMEmbedder()
                    self.load_seconds = time.perf_counter() - start
                    logger.info("Embedding model loaded in %.1fs", self.load_seconds)
        return self._model

    @property
    def dimension(self) -> int:
        return DIMENSION

    @property
    def short_name(self) -> str:
        return self.model_name.split("/")[-1]

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, DIMENSION), dtype=np.float32)
        return self._get_model()(texts, self.batch_size)

    def embed_query(self, text: str) -> np.ndarray:
        return self.embed_documents([text])[0]

    async def aembed_documents(self, texts: list[str]) -> np.ndarray:
        return await asyncio.to_thread(self.embed_documents, texts)

    async def aembed_query(self, text: str) -> np.ndarray:
        return await asyncio.to_thread(self.embed_query, text)


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    na, nb = float(np.linalg.norm(a)), float(np.linalg.norm(b))
    if na == 0 or nb == 0:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


embedding_service = EmbeddingService()
