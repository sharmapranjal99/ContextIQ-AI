# ContextIQ AI — Database Schema

Two stores are used:

- **MongoDB** (`contextiq_ai`, local Community Edition in development): all application data, chunk text and original files (GridFS).
- **ChromaDB** (persistent directory `backend/data/chroma`): vector embeddings + metadata for similarity search.

Collections, `$jsonSchema` validators (validation level `moderate`) and indexes are created automatically at startup by
`app/database/mongo.py::ensure_schema`. Nothing is seeded: no demo users, documents or analytics.

## MongoDB collections

| Collection | Purpose | Key fields | Indexes |
|---|---|---|---|
| `users` | Accounts | `email` (lowercase), `full_name`, `password_hash` (Argon2id), `role` (`user`/`admin`), `is_active`, `token_version`, `avatar_file_id`, `created_at`, `last_login_at` | **unique** `email` |
| `refresh_tokens` | Rotating refresh sessions | `user_id`, `token_hash` (SHA-256), `csrf_hash`, `family_id`, `remember_me`, `expires_at`, `revoked_at` | unique `token_hash`; `user_id`; **TTL** on `expires_at` |
| `password_reset_tokens` | One-time reset tokens | `user_id`, `token_hash`, `expires_at` | unique `token_hash`; **TTL** on `expires_at` |
| `knowledge_bases` | Document collections | `user_id`, `name`, `description`, `index_version` (cache invalidation), `suggested_questions` | `(user_id, created_at)`; **unique** `(user_id, name)` |
| `documents` | Document metadata | `user_id`, `knowledge_base_id`, `file_name`, `file_type`, `file_size`, `file_hash` (SHA-256), `file_id` (GridFS), `status`, `failure_reason`, `chunk_count`, `chunk_size`, `chunk_overlap`, `embedding_model`, `text_preview`, `extraction_metadata`, `processing_timings_ms` | `(user_id, created_at)`; `(knowledge_base_id, status)`; **unique** `(user_id, knowledge_base_id, file_hash)` |
| `document_chunks` | Chunk text + metadata | `chunk_id` (`<doc_id>:<index>`), `user_id`, `knowledge_base_id`, `document_id`, `chunk_index`, `text`, `page_number`, `char_count`, `token_estimate`, `start_offset`, `embedding_model`, `embedding_dimension`, `embedding` (384 × float32 as BSON Binary, 1,536 bytes — the durable copy of the vector) | unique `chunk_id`; `(document_id, chunk_index)`; `(user_id, knowledge_base_id)` |
| `indexing_jobs` | Persisted background jobs | `type` (`index_document`/`build_experiment`), `status` (`queued`/`running`/`completed`/`failed`), `stage`, `progress`, `error`, `attempts`, `stage_timings_ms` | `(status, created_at)`; `(user_id, created_at)`; `document_id` |
| `index_experiments` | Playground chunking experiments | `knowledge_base_id`, `chunk_size`, `chunk_overlap`, `collection` (Chroma), `status`, `chunk_count` | `(user_id, knowledge_base_id)` |
| `experiment_chunks` | Chunks of experiment indexes | like `document_chunks` + `experiment_id` (also stores `embedding`) | `(experiment_id, chunk_index)`; unique `chunk_id` |
| `conversations` | Chat threads | `user_id`, `knowledge_base_id`, `title`, `model`, `message_count`, `updated_at` | `(user_id, updated_at)` |
| `messages` | Chat messages | `conversation_id`, `user_id`, `role`, `content`, `sources` (snapshot incl. excerpt), `citations`, `retrieval`, `timings_ms`, `usage`, `model`, `grounded`, `insufficient_context`, `llm_called`, `stopped`, `trace` | `(conversation_id, created_at)`; `user_id` |
| `query_logs` | Analytics events (one per real query) | `source` (chat/playground/search/compare), `question` (optional, privacy setting), `mode`, `top_k`, `threshold`, `model`, `retrieved_count`, `avg_similarity`, `retrieval_ms`, `generation_ms`, `usage`, `document_ids`, `status`, `error_code`, `trace` | `(user_id, created_at)`; `created_at` |
| `feedback` | 👍 / 👎 on answers | `user_id`, `message_id`, `rating`, `model`, `knowledge_base_id` | **unique** `(user_id, message_id)` |
| `bookmarks` | Saved answers | `message_id`, `question`, `content`, `sources`, `note` | unique `(user_id, message_id)`; `(user_id, created_at)` |
| `notifications` | In-app notifications | `type`, `title`, `message`, `link`, `read` | `(user_id, read, created_at)` |
| `user_settings` | Preferences | theme, default model / mode / top-k / threshold / temperature, chat, notification and privacy preferences | **unique** `user_id` |
| `evaluation_datasets` | Question sets | `knowledge_base_id`, `name`, `questions[]` (`question`, `expected_answer`, `expected_document_ids`, `expected_chunk_ids`) | `(user_id, created_at)` |
| `evaluation_runs` | Runs + summary metrics | `dataset_id`, `config`, `status`, `progress`, `summary` | `(user_id, created_at)`; `dataset_id` |
| `evaluation_results` | Per-question results | `run_id`, metrics, retrieved chunks, answer | `run_id` |
| `system_logs` | Audit / error log | `event`, `level`, `category`, `user_id`, `details` | `created_at`; `(level, created_at)`; **TTL** 30 days |
| `files.*`, `avatars.*` | GridFS buckets | original uploads and avatars | GridFS defaults |

### Relationships

```
users 1─* knowledge_bases 1─* documents 1─* document_chunks ─── (same chunk_id) ─── Chroma vectors
users 1─* conversations 1─* messages 1─0..1 feedback / bookmarks
users 1─* evaluation_datasets 1─* evaluation_runs 1─* evaluation_results
documents ─ file_id ─► GridFS files ; indexing_jobs ─► documents | index_experiments
```

## ChromaDB

| Collection | Contents |
|---|---|
| `contextiq_chunks` | Main index for all users (cosine HNSW space). |
| `exp_<experiment_id>` | Playground experiment indexes, dropped when the experiment is deleted. |

Every vector's metadata: `user_id`, `knowledge_base_id`, `document_id`, `chunk_id`, `file_name`, `page_number` (−1 when unknown),
`chunk_index`, `embedding_model`, `creation_timestamp`. Every query uses
`{"$and": [{"user_id": …}, {"knowledge_base_id": …}, (optional) {"document_id": {"$in": …}}]}`, so vectors cannot cross users.

## Consistency rules

- **Indexing** deletes the document's old vectors and chunks, then upserts the new ones (idempotent, deterministic ids).
  On failure, partial vectors/chunks are removed and the document is marked `failed` with a readable reason.
- **Deletion** (`services/purge.py`) removes vectors (main + experiment collections), chunks, GridFS file, pending jobs and
  the document, then bumps the knowledge base `index_version` (invalidates BM25 and response caches).
- **Account deletion** removes every user-owned record, file and vector.
- **Source of truth for vectors**: MongoDB. Each chunk stores its embedding; ChromaDB is a local index rebuilt from it.
- **Startup sync** (`services/vector_sync.py`, background, idempotent): restores vectors missing from ChromaDB from the
  stored embeddings (no re-embedding), backfills embeddings for older chunks from ChromaDB, queues re-indexing when a
  chunk has neither, removes orphan vectors (skipping documents being indexed), and restores experiment indexes.
  `/api/v1/health` reports `vector_index: running | ready | failed`.
- **Manual recovery**: `python -m scripts.rebuild_index` runs the same sync; `--reembed` recomputes embeddings from the
  original files in GridFS (e.g. after changing the embedding model).
