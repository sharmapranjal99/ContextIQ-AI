"""Lightweight background indexing worker (no Celery/Redis).

* Jobs are persisted in `indexing_jobs`; an in-process asyncio queue feeds a small
  pool of workers bounded by MAX_CONCURRENT_INDEXING_JOBS.
* On startup, jobs left `queued`/`running` by a crash or restart are re-queued.
* Indexing is idempotent: old vectors/chunks for a document are replaced atomically
  per document (delete-then-insert keyed by deterministic chunk ids).
"""
from __future__ import annotations

import asyncio
import gc
import logging
import time

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.config import settings
from app.database.mongo import mongo
from app.models.enums import DocumentStatus, JobStatus, JobType, NotificationType
from app.rag.chunking import ChunkingService
from app.rag.cleaning import TextCleaningService
from app.rag.embeddings import embedding_service
from app.rag.loader import DocumentLoaderService, DocumentProcessingError
from app.rag.retrievers import bm25_cache
from app.rag.vector_store import pack_vector, vector_store
from app.services.notifications import log_event, notify
from app.services.purge import bump_index_version
from app.utils.common import utcnow

logger = logging.getLogger("contextiq.worker")

TEXT_PREVIEW_CHARS = 50_000


class _DocumentDeleted(Exception):
    """Raised when a document is deleted while it is being indexed."""


class IndexingWorker:
    def __init__(self):
        self.queue: asyncio.Queue[ObjectId] = asyncio.Queue()
        self._tasks: list[asyncio.Task] = []
        self.loader = DocumentLoaderService()
        self.cleaner = TextCleaningService()
        self.running = False

    @property
    def db(self) -> AsyncDatabase:
        return mongo.db

    async def start(self) -> None:
        if self.running:
            return
        self.running = True
        await self.recover()
        for i in range(max(1, settings.MAX_CONCURRENT_INDEXING_JOBS)):
            self._tasks.append(asyncio.create_task(self._loop(i), name=f"indexer-{i}"))

    async def stop(self) -> None:
        self.running = False
        for t in self._tasks:
            t.cancel()
        for t in self._tasks:
            try:
                await t
            except (asyncio.CancelledError, Exception):
                pass
        self._tasks.clear()

    async def recover(self) -> None:
        """Re-queue jobs interrupted by a backend restart."""
        stale = await self.db.indexing_jobs.find(
            {"status": {"$in": [JobStatus.QUEUED, JobStatus.RUNNING]}}).sort(
            "created_at", 1).to_list(None)
        for job in stale:
            await self.db.indexing_jobs.update_one(
                {"_id": job["_id"]},
                {"$set": {"status": JobStatus.QUEUED, "stage": "queued", "progress": 0,
                          "recovered": True}})
            if job.get("document_id"):
                await self.db.documents.update_one(
                    {"_id": job["document_id"], "status": {"$ne": DocumentStatus.INDEXED}},
                    {"$set": {"status": DocumentStatus.UPLOADED}})
            self.queue.put_nowait(job["_id"])
        if stale:
            logger.info("Recovered %d interrupted indexing job(s)", len(stale))

    async def create_job(self, *, user_id: ObjectId, job_type: str,
                         document_id: ObjectId | None = None,
                         experiment_id: ObjectId | None = None,
                         knowledge_base_id: ObjectId | None = None) -> ObjectId:
        now = utcnow()
        res = await self.db.indexing_jobs.insert_one({
            "user_id": user_id, "type": job_type, "document_id": document_id,
            "experiment_id": experiment_id, "knowledge_base_id": knowledge_base_id,
            "status": JobStatus.QUEUED, "stage": "queued", "progress": 0, "error": None,
            "attempts": 0, "created_at": now, "started_at": None, "finished_at": None,
            "stage_timings_ms": {},
        })
        self.queue.put_nowait(res.inserted_id)
        return res.inserted_id

    async def _loop(self, n: int) -> None:
        while self.running:
            job_id = await self.queue.get()
            try:
                job = await self.db.indexing_jobs.find_one({"_id": job_id})
                if not job or job["status"] not in (JobStatus.QUEUED, JobStatus.RUNNING):
                    continue
                await self.db.indexing_jobs.update_one(
                    {"_id": job_id}, {"$set": {"status": JobStatus.RUNNING,
                                               "started_at": utcnow()},
                                      "$inc": {"attempts": 1}})
                if job["type"] == JobType.BUILD_EXPERIMENT:
                    await self._build_experiment(job)
                else:
                    await self._index_document(job)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Worker %d crashed on job %s", n, job_id)
            finally:
                self.queue.task_done()
                if self.queue.empty():
                    gc.collect()  # return per-job temporaries (text, chunks) before idling

    async def _job(self, job_id, **fields) -> None:
        await self.db.indexing_jobs.update_one({"_id": job_id}, {"$set": fields})

    async def _doc_status(self, doc_id, status: str, job_id, progress: int,
                          **extra) -> bool:
        res = await self.db.documents.update_one({"_id": doc_id},
                                                 {"$set": {"status": status,
                                                           "updated_at": utcnow(), **extra}})
        await self._job(job_id, stage=status, progress=progress)
        return res.matched_count == 1  # False => document was deleted meanwhile

    async def _read_file(self, file_id) -> bytes:
        stream = await mongo.files.open_download_stream(file_id)
        return await stream.read()

    async def _extract(self, data: bytes, file_type: str) -> list:
        loaded = await asyncio.to_thread(self.loader.load, data, file_type)
        join = file_type == "pdf"  # PDFs hard-wrap lines; other formats keep structure
        for s in loaded.sections:
            s.text = self.cleaner.clean(s.text, join_wrapped_lines=join)
        loaded.sections = [s for s in loaded.sections if s.text]
        if not loaded.sections:
            raise DocumentProcessingError("No usable text remained after cleaning.")
        return loaded

    # ---------------- main document indexing ----------------
    async def _index_document(self, job: dict) -> None:
        job_id, doc_id = job["_id"], job["document_id"]
        doc = await self.db.documents.find_one({"_id": doc_id})
        if not doc:
            await self._job(job_id, status=JobStatus.FAILED, error="Document no longer exists",
                            finished_at=utcnow())
            return
        timings: dict[str, float] = {}
        chunk_size = doc.get("chunk_size") or settings.DEFAULT_CHUNK_SIZE
        overlap = doc.get("chunk_overlap") or settings.DEFAULT_CHUNK_OVERLAP
        try:
            t = time.perf_counter()
            await self._doc_status(doc_id, DocumentStatus.PROCESSING, job_id, 10,
                                   failure_reason=None)
            data = await self._read_file(doc["file_id"])
            loaded = await self._extract(data, doc["file_type"])
            del data  # the original bytes are no longer needed
            timings["extraction_ms"] = (time.perf_counter() - t) * 1000

            t = time.perf_counter()
            if not await self._doc_status(doc_id, DocumentStatus.CHUNKING, job_id, 30):
                return
            chunks = ChunkingService(chunk_size, overlap).split(loaded.sections)
            if not chunks:
                raise DocumentProcessingError("Text extraction produced no chunks.")
            if len(chunks) > settings.MAX_CHUNKS_PER_DOCUMENT:
                raise DocumentProcessingError(
                    f"This document produces {len(chunks):,} chunks, above the limit of "
                    f"{settings.MAX_CHUNKS_PER_DOCUMENT:,} per document. Split it into smaller "
                    "files and upload them separately.")
            timings["chunking_ms"] = (time.perf_counter() - t) * 1000

            if not await self._doc_status(doc_id, DocumentStatus.EMBEDDING, job_id, 45):
                return
            now = utcnow()
            model = embedding_service.model_name
            # Idempotent replace: remove stale vectors/chunks from any previous run first.
            await vector_store.adelete_where({"document_id": str(doc_id)})
            await self.db.document_chunks.delete_many({"document_id": doc_id})
            # Stream: embed → store → release, one batch at a time (bounded memory).
            embed_ms = store_ms = 0.0
            step = max(16, settings.EMBEDDING_BATCH_SIZE * 4)
            for i in range(0, len(chunks), step):
                batch = chunks[i:i + step]
                te = time.perf_counter()
                vectors = await embedding_service.aembed_documents([c.text for c in batch])
                embed_ms += (time.perf_counter() - te) * 1000
                if not await self.db.documents.find_one({"_id": doc_id}, {"_id": 1}):
                    raise _DocumentDeleted()
                ts = time.perf_counter()
                ids = [f"{doc_id}:{c.index}" for c in batch]
                await vector_store.aupsert(ids, vectors, [c.text for c in batch], [{
                    "user_id": str(doc["user_id"]),
                    "knowledge_base_id": str(doc["knowledge_base_id"]),
                    "document_id": str(doc_id), "chunk_id": ids[j], "file_name": doc["file_name"],
                    "page_number": c.page_number if c.page_number is not None else -1,
                    "chunk_index": c.index, "embedding_model": model,
                    "creation_timestamp": now.isoformat()} for j, c in enumerate(batch)])
                await self.db.document_chunks.insert_many([{
                    "chunk_id": ids[j], "user_id": doc["user_id"],
                    "knowledge_base_id": doc["knowledge_base_id"], "document_id": doc_id,
                    "file_name": doc["file_name"], "chunk_index": c.index, "text": c.text,
                    "page_number": c.page_number, "char_count": c.char_count,
                    "token_estimate": c.token_estimate, "start_offset": c.start_offset,
                    "embedding_model": model, "embedding_dimension": int(vectors.shape[1]),
                    "chunk_size": chunk_size, "chunk_overlap": overlap, "created_at": now,
                    "embedding": pack_vector(vectors[j]),  # durable copy (Chroma is rebuildable)
                } for j, c in enumerate(batch)])
                store_ms += (time.perf_counter() - ts) * 1000
                del vectors
                await self._job(job_id, progress=45 + int(50 * min(1.0, (i + step) / len(chunks))))
            timings["embedding_ms"] = embed_ms
            timings["storage_ms"] = store_ms

            full = loaded.full_text
            still_there = await self._doc_status(
                doc_id, DocumentStatus.INDEXED, job_id, 100, chunk_count=len(chunks),
                indexed_at=utcnow(), embedding_model=model,
                embedding_dimension=embedding_service.dimension, chunk_size=chunk_size,
                chunk_overlap=overlap, char_count=len(full),
                text_preview=full[:TEXT_PREVIEW_CHARS],
                text_truncated=len(full) > TEXT_PREVIEW_CHARS,
                extraction_metadata=loaded.metadata, processing_timings_ms=timings,
                failure_reason=None)
            if not still_there:  # deleted at the last moment -> clean up what we wrote
                await vector_store.adelete_where({"document_id": str(doc_id)})
                await self.db.document_chunks.delete_many({"document_id": doc_id})
                return
            await bump_index_version(self.db, doc["knowledge_base_id"])
            bm25_cache.clear()
            await self._job(job_id, status=JobStatus.COMPLETED, finished_at=utcnow(),
                            stage_timings_ms=timings, chunk_count=len(chunks))
            await notify(self.db, doc["user_id"], NotificationType.INDEXING_SUCCESS,
                         "Document indexed",
                         f"“{doc['file_name']}” was indexed into {len(chunks)} chunks.",
                         link=f"/documents/{doc_id}")
        except Exception as exc:
            reason = str(exc) if isinstance(exc, DocumentProcessingError) else \
                f"Unexpected processing error: {type(exc).__name__}"
            if not isinstance(exc, DocumentProcessingError):
                logger.exception("Indexing failed for document %s", doc_id)
            # Remove any partially written vectors so stores stay consistent.
            try:
                await vector_store.adelete_where({"document_id": str(doc_id)})
                await self.db.document_chunks.delete_many({"document_id": doc_id})
            except Exception:
                logger.exception("Cleanup after failure also failed")
            await self.db.documents.update_one(
                {"_id": doc_id}, {"$set": {"status": DocumentStatus.FAILED,
                                           "failure_reason": reason, "chunk_count": 0,
                                           "updated_at": utcnow()}})
            await self._job(job_id, status=JobStatus.FAILED, error=reason, finished_at=utcnow(),
                            stage_timings_ms=timings)
            await notify(self.db, doc["user_id"], NotificationType.INDEXING_FAILED,
                         "Indexing failed", f"“{doc['file_name']}”: {reason}",
                         link=f"/documents/{doc_id}")
            await log_event(self.db, "indexing.failed", level="warning", category="indexing",
                            user_id=doc["user_id"],
                            details={"document_id": str(doc_id), "reason": reason})

    # ---------------- playground experiment indexes ----------------
    async def _build_experiment(self, job: dict) -> None:
        job_id, exp_id = job["_id"], job["experiment_id"]
        exp = await self.db.index_experiments.find_one({"_id": exp_id})
        if not exp:
            await self._job(job_id, status=JobStatus.FAILED, error="Experiment deleted",
                            finished_at=utcnow())
            return
        try:
            await self.db.index_experiments.update_one({"_id": exp_id},
                                                       {"$set": {"status": "building"}})
            docs = await self.db.documents.find(
                {"knowledge_base_id": exp["knowledge_base_id"], "user_id": exp["user_id"],
                 "status": DocumentStatus.INDEXED}).to_list(None)
            if not docs:
                raise DocumentProcessingError("The knowledge base has no indexed documents.")
            chunker = ChunkingService(exp["chunk_size"], exp["chunk_overlap"])
            vector_store.drop_collection(exp["collection"])
            await self.db.experiment_chunks.delete_many({"experiment_id": exp_id})
            total = 0
            for n, doc in enumerate(docs, start=1):
                data = await self._read_file(doc["file_id"])
                loaded = await self._extract(data, doc["file_type"])
                chunks = chunker.split(loaded.sections)
                if not chunks:
                    continue
                texts = [c.text for c in chunks]
                emb = await embedding_service.aembed_documents(texts)
                ids = [f"{exp_id}:{doc['_id']}:{c.index}" for c in chunks]
                metas = [{"user_id": str(doc["user_id"]),
                          "knowledge_base_id": str(doc["knowledge_base_id"]),
                          "document_id": str(doc["_id"]), "chunk_id": ids[i],
                          "file_name": doc["file_name"],
                          "page_number": c.page_number if c.page_number is not None else -1,
                          "chunk_index": c.index, "embedding_model": embedding_service.model_name,
                          "creation_timestamp": utcnow().isoformat()}
                         for i, c in enumerate(chunks)]
                await vector_store.aupsert(ids, emb, texts, metas, collection=exp["collection"])
                await self.db.experiment_chunks.insert_many([{
                    "chunk_id": ids[i], "experiment_id": exp_id, "user_id": doc["user_id"],
                    "knowledge_base_id": doc["knowledge_base_id"], "document_id": doc["_id"],
                    "file_name": doc["file_name"], "chunk_index": c.index, "text": c.text,
                    "page_number": c.page_number, "char_count": c.char_count,
                    "embedding_model": embedding_service.model_name, "created_at": utcnow(),
                    "embedding": pack_vector(emb[i]),
                } for i, c in enumerate(chunks)])
                total += len(chunks)
                await self._job(job_id, progress=int(100 * n / len(docs)), stage="embedding")
            await self.db.index_experiments.update_one(
                {"_id": exp_id}, {"$set": {"status": "ready", "chunk_count": total,
                                           "document_count": len(docs), "ready_at": utcnow()}})
            await self._job(job_id, status=JobStatus.COMPLETED, progress=100,
                            finished_at=utcnow())
            bm25_cache.clear()
        except Exception as exc:
            reason = str(exc) if isinstance(exc, DocumentProcessingError) else \
                f"Unexpected error: {type(exc).__name__}"
            logger.exception("Experiment build failed")
            await self.db.index_experiments.update_one({"_id": exp_id},
                                                       {"$set": {"status": "failed",
                                                                 "error": reason}})
            await self._job(job_id, status=JobStatus.FAILED, error=reason, finished_at=utcnow())


worker = IndexingWorker()
