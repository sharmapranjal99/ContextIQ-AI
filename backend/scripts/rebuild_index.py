"""Rebuild the local ChromaDB vector index.

Default: restore every vector from the embeddings stored in MongoDB (fast, no model
needed). This also runs automatically at server startup.
With --reembed: recompute embeddings from the original files in GridFS (slow; use
after changing the embedding model).

Usage (from the backend folder, venv active):
    python -m scripts.rebuild_index              # restore from MongoDB
    python -m scripts.rebuild_index --reembed    # re-embed every indexed document
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import mongo as mongo_db  # noqa: E402
from app.models.enums import JobStatus, JobType  # noqa: E402
from app.rag.vector_store import vector_store  # noqa: E402
from app.services.indexing_worker import IndexingWorker  # noqa: E402
from app.services.vector_sync import sync_vectors  # noqa: E402
from app.utils.common import utcnow  # noqa: E402


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--reembed", action="store_true",
                        help="Re-embed every indexed document from its original file")
    args = parser.parse_args()

    db = await mongo_db.connect()
    worker = IndexingWorker()  # used directly; no background loop needed
    if not args.reembed:
        try:
            result = await sync_vectors(db)
            print("Restored from MongoDB:", result)
            return 0
        finally:
            await mongo_db.close()
    try:
        docs = await db.documents.find({"status": "indexed"}).to_list(None)
        todo = []
        for d in docs:
            has_vectors = bool(vector_store.get({"document_id": str(d["_id"])}, limit=1)["ids"])
            if args.reembed or not has_vectors:
                todo.append(d)
        print(f"{len(docs)} indexed document(s); rebuilding {len(todo)}.")
        for i, d in enumerate(todo, start=1):
            res = await db.indexing_jobs.insert_one({
                "user_id": d["user_id"], "type": JobType.INDEX_DOCUMENT, "document_id": d["_id"],
                "knowledge_base_id": d["knowledge_base_id"], "status": JobStatus.RUNNING,
                "stage": "queued", "progress": 0, "error": None, "attempts": 1,
                "created_at": utcnow(), "started_at": utcnow(), "finished_at": None,
                "stage_timings_ms": {}, "source": "rebuild_index"})
            job = await db.indexing_jobs.find_one({"_id": res.inserted_id})
            await worker._index_document(job)
            doc = await db.documents.find_one({"_id": d["_id"]}, {"status": 1, "chunk_count": 1})
            print(f"[{i}/{len(todo)}] {d['file_name']}: {doc['status']} ({doc.get('chunk_count', 0)} chunks)")
        return 0
    finally:
        await mongo_db.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
