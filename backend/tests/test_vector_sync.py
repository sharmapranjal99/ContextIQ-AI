"""MongoDB is the durable source of truth for vectors; ChromaDB is rebuilt from it.
These tests simulate an ephemeral host (local vector index wiped on restart)."""
import asyncio

import numpy as np
from bson import ObjectId

from app.rag.vector_store import pack_vector, unpack_vector, vector_store
from app.services.vector_sync import sync_vectors
from tests.conftest import API, wait_indexed


def _vectors(doc_id: str) -> dict:
    got = vector_store.get({"document_id": doc_id}, include_embeddings=True)
    return dict(zip(got["ids"], got["embeddings"]))


async def test_embeddings_are_stored_in_mongodb_but_never_returned(client, user, indexed_kb, db):
    doc_id = indexed_kb["doc"]["id"]
    rows = await db.document_chunks.find({"document_id": ObjectId(doc_id)}).to_list(None)
    assert rows and all(len(r["embedding"]) == 384 * 4 for r in rows)
    stored = {r["chunk_id"]: unpack_vector(r["embedding"]) for r in rows}
    for cid, vec in _vectors(doc_id).items():
        assert np.allclose(stored[cid], vec, atol=1e-6)
    listing = (await client.get(f"{API}/documents/{doc_id}/chunks", headers=user["headers"])).json()
    assert all("embedding" not in c for c in listing["items"])
    explorer = (await client.get(f"{API}/chunks", headers=user["headers"])).json()
    assert all("embedding" not in c for c in explorer["items"])


async def test_wiped_vector_index_is_restored_from_mongodb(client, user, indexed_kb, db):
    doc_id, kb_id = indexed_kb["doc"]["id"], indexed_kb["kb"]["id"]

    async def search():
        r = await client.post(f"{API}/rag/search", headers=user["headers"], json={
            "knowledge_base_id": kb_id, "query": "third normal form transitive dependencies",
            "mode": "semantic", "threshold": None})
        return [(x["chunk_id"], round(x["similarity"], 5)) for x in r.json()["results"]]

    before, results_before = _vectors(doc_id), await search()
    vector_store.delete_where({"document_id": doc_id})  # simulate Render's wiped disk
    assert not _vectors(doc_id) and not await search()
    result = await sync_vectors(db)
    assert result["restored"] >= len(before)
    after = _vectors(doc_id)
    assert set(after) == set(before)
    assert all(np.allclose(after[k], before[k], atol=1e-6) for k in before)
    assert results_before and await search() == results_before  # identical ranking and scores
    health = (await client.get(f"{API}/health")).json()
    assert health["services"]["vector_index"] == "ready"


async def test_orphan_vectors_are_removed(db, indexed_kb):
    ghost = str(ObjectId())
    vector_store.upsert(["ghost:0"], np.ones((1, 384), dtype=np.float32) / np.sqrt(384), ["x"],
                        [{"user_id": str(ObjectId()), "knowledge_base_id": str(ObjectId()),
                          "document_id": ghost, "chunk_id": "ghost:0", "chunk_index": 0,
                          "page_number": -1, "file_name": "gone.txt"}])
    result = await sync_vectors(db)
    assert result["orphans_removed"] >= 1
    assert not vector_store.get({"document_id": ghost})["ids"]


async def test_legacy_chunks_are_backfilled_from_chroma(db, indexed_kb):
    doc_id = indexed_kb["doc"]["id"]
    vecs = _vectors(doc_id)
    await db.document_chunks.update_many({"document_id": ObjectId(doc_id)}, {"$unset": {"embedding": ""}})
    result = await sync_vectors(db)
    assert result["backfilled"] >= len(vecs)
    for r in await db.document_chunks.find({"document_id": ObjectId(doc_id)}).to_list(None):
        assert np.allclose(unpack_vector(r["embedding"]), vecs[r["chunk_id"]], atol=1e-6)


async def test_chunks_without_any_vector_are_reindexed(client, user, db, indexed_kb):
    doc_id = indexed_kb["doc"]["id"]
    await db.document_chunks.update_many({"document_id": ObjectId(doc_id)}, {"$unset": {"embedding": ""}})
    vector_store.delete_where({"document_id": doc_id})
    result = await sync_vectors(db)
    assert result["reindex_queued"] >= 1
    await asyncio.sleep(0.5)
    doc = await wait_indexed(client, user, doc_id)
    assert doc["status"] == "indexed" and _vectors(doc_id)
    assert all(r.get("embedding") for r in await db.document_chunks.find({"document_id": ObjectId(doc_id)}).to_list(None))


def test_pack_roundtrip():
    v = np.random.default_rng(1).normal(size=384).astype(np.float32)
    assert np.array_equal(unpack_vector(pack_vector(v)), v)
