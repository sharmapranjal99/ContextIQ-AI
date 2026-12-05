"""VectorStoreService — ChromaDB persistence and filtered cosine similarity search.

Every vector carries user_id + knowledge_base_id metadata, and *every* query is
filtered by both, so one user's vectors can never be returned to another user.

MongoDB is the durable source of truth for embeddings (each chunk document stores
its vector as compact float32 bytes); ChromaDB is a fast local index that can be
rebuilt from MongoDB at any time (see app/services/vector_sync.py). This keeps
search working on hosts whose local disk is wiped on restart.
"""
from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass
from typing import Any

import numpy as np
from bson import Binary

from app.config import settings

logger = logging.getLogger("contextiq.vectors")

MAIN_COLLECTION = "contextiq_chunks"


def pack_vector(vec: np.ndarray) -> Binary:
    """Store an embedding compactly in MongoDB (384 × float32 = 1,536 bytes)."""
    return Binary(np.asarray(vec, dtype="<f4").tobytes())


def unpack_vector(data: bytes) -> np.ndarray:
    return np.frombuffer(bytes(data), dtype="<f4")


def chunk_metadata(chunk: dict) -> dict:
    """Chroma metadata for a chunk document stored in MongoDB."""
    page = chunk.get("page_number")
    created = chunk.get("created_at")
    return {
        "user_id": str(chunk["user_id"]), "knowledge_base_id": str(chunk["knowledge_base_id"]),
        "document_id": str(chunk["document_id"]), "chunk_id": chunk["chunk_id"],
        "file_name": chunk.get("file_name", ""), "page_number": page if page is not None else -1,
        "chunk_index": int(chunk.get("chunk_index", 0)),
        "embedding_model": chunk.get("embedding_model") or settings.EMBEDDING_MODEL,
        "creation_timestamp": created.isoformat() if created else "",
    }


@dataclass
class VectorHit:
    chunk_id: str
    text: str
    metadata: dict[str, Any]
    similarity: float  # cosine similarity in [-1, 1]


class VectorStoreService:
    def __init__(self, persist_directory: str | None = None):
        self.persist_directory = persist_directory or settings.CHROMA_PERSIST_DIRECTORY
        self._client = None
        self._lock = threading.Lock()

    @property
    def client(self):
        if self._client is None:
            with self._lock:
                if self._client is None:
                    import chromadb
                    from chromadb.config import Settings as ChromaSettings

                    chroma_settings = ChromaSettings(
                        anonymized_telemetry=False, allow_reset=settings.APP_ENV == "test",
                        # keep only recently used index segments in memory
                        chroma_segment_cache_policy="LRU",
                        chroma_memory_limit_bytes=settings.CHROMA_CACHE_LIMIT_MB * 1024 * 1024)
                    if settings.CHROMA_SERVER_HOST:
                        self._client = chromadb.HttpClient(host=settings.CHROMA_SERVER_HOST,
                                                           port=settings.CHROMA_SERVER_PORT,
                                                           settings=chroma_settings)
                    else:
                        self._client = chromadb.PersistentClient(path=self.persist_directory,
                                                                 settings=chroma_settings)
        return self._client

    def collection(self, name: str = MAIN_COLLECTION):
        return self.client.get_or_create_collection(
            name=name, metadata={"hnsw:space": "cosine"}, embedding_function=None)

    # ---------------- writes ----------------
    def upsert(self, ids: list[str], embeddings: np.ndarray, documents: list[str],
               metadatas: list[dict], collection: str = MAIN_COLLECTION) -> None:
        col = self.collection(collection)
        batch = 500
        for i in range(0, len(ids), batch):
            col.upsert(ids=ids[i:i + batch], embeddings=embeddings[i:i + batch].tolist(),
                       documents=documents[i:i + batch], metadatas=metadatas[i:i + batch])

    def delete_where(self, where: dict, collection: str = MAIN_COLLECTION) -> None:
        self.collection(collection).delete(where=where)

    def drop_collection(self, name: str) -> None:
        try:
            self.client.delete_collection(name)
        except Exception:
            pass

    # ---------------- reads ----------------
    @staticmethod
    def scope_filter(user_id: str, knowledge_base_id: str,
                     document_ids: list[str] | None = None) -> dict:
        clauses: list[dict] = [{"user_id": user_id}, {"knowledge_base_id": knowledge_base_id}]
        if document_ids:
            clauses.append({"document_id": {"$in": document_ids}})
        return {"$and": clauses}

    def query(self, embedding: np.ndarray, where: dict, n_results: int,
              collection: str = MAIN_COLLECTION) -> list[VectorHit]:
        col = self.collection(collection)
        if n_results <= 0:
            return []
        res = col.query(query_embeddings=[embedding.tolist()], n_results=n_results, where=where,
                        include=["documents", "metadatas", "distances"])
        hits: list[VectorHit] = []
        ids = (res.get("ids") or [[]])[0]
        for i, cid in enumerate(ids):
            dist = float(res["distances"][0][i])
            hits.append(VectorHit(chunk_id=cid, text=res["documents"][0][i] or "",
                                  metadata=dict(res["metadatas"][0][i] or {}),
                                  similarity=1.0 - dist))  # chroma cosine distance = 1 - cos
        return hits

    def get_embeddings(self, ids: list[str], where: dict,
                       collection: str = MAIN_COLLECTION) -> dict[str, np.ndarray]:
        if not ids:
            return {}
        res = self.collection(collection).get(ids=ids, where=where, include=["embeddings"])
        out = {}
        embs = res.get("embeddings")
        for i, cid in enumerate(res.get("ids") or []):
            out[cid] = np.asarray(embs[i], dtype=np.float32)
        return out

    def get(self, where: dict, limit: int | None = None, include_embeddings: bool = False,
            collection: str = MAIN_COLLECTION) -> dict:
        include = ["metadatas", "documents"] + (["embeddings"] if include_embeddings else [])
        return self.collection(collection).get(where=where, limit=limit, include=include)

    def count(self, where: dict | None = None, collection: str = MAIN_COLLECTION) -> int:
        col = self.collection(collection)
        if where is None:
            return col.count()
        return len(col.get(where=where, include=[]).get("ids") or [])

    def heartbeat(self) -> bool:
        try:
            self.client.heartbeat()
            return True
        except Exception:
            return False

    # async wrappers (Chroma's client is synchronous)
    async def aquery(self, *args, **kwargs) -> list[VectorHit]:
        return await asyncio.to_thread(self.query, *args, **kwargs)

    async def aupsert(self, *args, **kwargs) -> None:
        await asyncio.to_thread(self.upsert, *args, **kwargs)

    async def adelete_where(self, *args, **kwargs) -> None:
        await asyncio.to_thread(self.delete_where, *args, **kwargs)

    async def aget_embeddings(self, *args, **kwargs) -> dict[str, np.ndarray]:
        return await asyncio.to_thread(self.get_embeddings, *args, **kwargs)


vector_store = VectorStoreService()
