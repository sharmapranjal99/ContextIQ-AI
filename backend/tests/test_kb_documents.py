from app.rag.vector_store import vector_store
from tests.conftest import API, SAMPLE_TEXT, create_kb, register, upload, wait_indexed


async def test_kb_crud_and_validation(client, user):
    kb = await create_kb(client, user, "College Notes")
    assert kb["document_count"] == 0 and kb["indexing_status"] == "empty"
    dup = await client.post(f"{API}/knowledge-bases", headers=user["headers"], json={"name": "College Notes"})
    assert dup.status_code == 409
    empty = await client.post(f"{API}/knowledge-bases", headers=user["headers"], json={"name": "   "})
    assert empty.status_code == 422
    r = await client.patch(f"{API}/knowledge-bases/{kb['id']}", headers=user["headers"],
                           json={"name": "College Notes 2", "description": "updated"})
    assert r.status_code == 200 and r.json()["description"] == "updated"
    lst = await client.get(f"{API}/knowledge-bases", headers=user["headers"], params={"q": "college"})
    assert lst.json()["total"] >= 1
    d = await client.delete(f"{API}/knowledge-bases/{kb['id']}", headers=user["headers"])
    assert d.status_code == 204
    assert (await client.get(f"{API}/knowledge-bases/{kb['id']}", headers=user["headers"])).status_code == 404


async def test_new_user_has_empty_dashboard(client):
    u = await register(client)
    r = await client.get(f"{API}/dashboard", headers=u["headers"])
    stats = r.json()["stats"]
    assert stats["documents"] == 0 and stats["queries"] == 0
    assert stats["avg_retrieval_ms"] is None and stats["avg_similarity"] is None  # N/A, not 0


async def test_upload_validation(client, user):
    kb = await create_kb(client, user)
    res = await upload(client, user, kb["id"], [
        ("fake.pdf", b"this is not a pdf", "application/pdf"),
        ("prog.exe", b"MZ\x90", "application/octet-stream"),
        ("empty.txt", b"", "text/plain"),
        ("binary.txt", b"\x00\x01\x02\x03", "text/plain"),
    ])
    assert res["accepted"] == 0 and res["rejected"] == 4
    assert all(r["status"] == "rejected" for r in res["results"])


async def test_upload_index_chunks_and_duplicate(client, user):
    kb = await create_kb(client, user)
    res = await upload(client, user, kb["id"], [("dbms.txt", SAMPLE_TEXT.encode(), "text/plain")])
    assert res["accepted"] == 1
    doc = await wait_indexed(client, user, res["results"][0]["document_id"])
    assert doc["status"] == "indexed" and doc["chunk_count"] >= 1
    assert doc["embedding_dimension"] == 384 and "text_preview" in doc
    dup = await upload(client, user, kb["id"], [("copy.txt", SAMPLE_TEXT.encode(), "text/plain")])
    assert dup["results"][0]["status"] == "duplicate"
    chunks = await client.get(f"{API}/documents/{doc['id']}/chunks", headers=user["headers"])
    assert chunks.json()["total"] == doc["chunk_count"]
    dl = await client.get(f"{API}/documents/{doc['id']}/download", headers=user["headers"])
    assert dl.status_code == 200 and dl.content == SAMPLE_TEXT.encode()
    # vectors carry ownership metadata
    got = vector_store.get({"document_id": doc["id"]})
    assert got["ids"] and all(m["user_id"] == user["id"] and m["knowledge_base_id"] == kb["id"]
                              for m in got["metadatas"])


async def test_failed_indexing_reports_reason_and_can_retry(client, user):
    import pymupdf

    kb = await create_kb(client, user)
    pdf = pymupdf.open()
    page = pdf.new_page()
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 20, 20), 0)
    pix.clear_with(120)
    page.insert_image(pymupdf.Rect(10, 10, 100, 100), pixmap=pix)
    res = await upload(client, user, kb["id"], [("scan.pdf", pdf.tobytes(), "application/pdf")])
    doc = await wait_indexed(client, user, res["results"][0]["document_id"])
    assert doc["status"] == "failed" and "OCR required" in doc["failure_reason"]
    retry = await client.post(f"{API}/documents/{doc['id']}/reindex", headers=user["headers"])
    assert retry.status_code == 202
    doc = await wait_indexed(client, user, doc["id"])
    assert doc["status"] == "failed"
    notes = await client.get(f"{API}/notifications", headers=user["headers"])
    assert any(n["type"] == "indexing_failed" for n in notes.json()["items"])


async def test_delete_document_removes_vectors_chunks_and_file(client, user, indexed_kb, db):
    doc_id = indexed_kb["doc"]["id"]
    assert vector_store.get({"document_id": doc_id})["ids"]
    r = await client.delete(f"{API}/documents/{doc_id}", headers=user["headers"])
    assert r.status_code == 204
    assert not vector_store.get({"document_id": doc_id})["ids"]
    from app.utils.common import to_object_id

    assert await db.document_chunks.count_documents({"document_id": to_object_id(doc_id)}) == 0
    assert (await client.get(f"{API}/documents/{doc_id}", headers=user["headers"])).status_code == 404


async def test_rename_document_updates_citation_name(client, user, indexed_kb):
    doc_id = indexed_kb["doc"]["id"]
    r = await client.patch(f"{API}/documents/{doc_id}", headers=user["headers"], json={"file_name": "renamed"})
    assert r.status_code == 200 and r.json()["file_name"] == "renamed.txt"
    metas = vector_store.get({"document_id": doc_id})["metadatas"]
    assert all(m["file_name"] == "renamed.txt" for m in metas)


async def test_cross_user_isolation(client, user, indexed_kb):
    other = await register(client, "Mallory")
    kb_id, doc_id = indexed_kb["kb"]["id"], indexed_kb["doc"]["id"]
    chunk_id = (await client.get(f"{API}/documents/{doc_id}/chunks", headers=user["headers"])).json()["items"][0]["chunk_id"]
    h = other["headers"]
    checks = [
        await client.get(f"{API}/knowledge-bases/{kb_id}", headers=h),
        await client.get(f"{API}/documents/{doc_id}", headers=h),
        await client.get(f"{API}/documents/{doc_id}/download", headers=h),
        await client.get(f"{API}/documents/{doc_id}/chunks", headers=h),
        await client.get(f"{API}/chunks/{chunk_id}", headers=h),
        await client.delete(f"{API}/documents/{doc_id}", headers=h),
        await client.post(f"{API}/rag/search", headers=h, json={"knowledge_base_id": kb_id, "query": "normal form"}),
        await client.post(f"{API}/documents/upload", headers=h, data={"knowledge_base_id": kb_id},
                          files=[("files", ("x.txt", b"hello", "text/plain"))]),
    ]
    assert all(r.status_code == 404 for r in checks), [r.status_code for r in checks]
    assert (await client.get(f"{API}/documents", headers=h)).json()["total"] == 0
    assert (await client.get(f"{API}/chunks", headers=h)).json()["total"] == 0


async def test_empty_knowledge_base_search_returns_nothing(client, user):
    kb = await create_kb(client, user)
    for mode in ("semantic", "keyword", "hybrid"):
        r = await client.post(f"{API}/rag/search", headers=user["headers"],
                              json={"knowledge_base_id": kb["id"], "query": "anything", "mode": mode})
        assert r.status_code == 200 and r.json()["results"] == []


async def test_chunk_explorer_endpoints(client, user, indexed_kb):
    chunks = (await client.get(f"{API}/chunks", headers=user["headers"],
                               params={"knowledge_base_id": indexed_kb["kb"]["id"]})).json()
    cid = chunks["items"][0]["chunk_id"]
    detail = (await client.get(f"{API}/chunks/{cid}", headers=user["headers"])).json()
    assert len(detail["embedding"]) == 384
    sim = await client.get(f"{API}/chunks/{cid}/similar", headers=user["headers"])
    assert sim.status_code == 200 and all(i["chunk_id"] != cid for i in sim.json()["items"])
