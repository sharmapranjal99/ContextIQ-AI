# ContextIQ AI — Architecture

ContextIQ AI is a **modular monolith**: one FastAPI backend process and one React single-page app.
There is no Docker, Redis, Celery or microservice layer, and no GPU is required: embeddings and reranking run on
ONNX Runtime on the CPU inside the backend process.

```
┌──────────────────────────── Browser (React + Vite SPA) ────────────────────────────┐
│ Pages (28) · Zustand stores · Axios client (in-memory access token, auto-refresh) │
│ SSE reader for streaming chat · Recharts · React Markdown (sanitised)             │
└───────────────────────────────┬────────────────────────────────────────────────────┘
                                │ HTTPS  /api/v1  (Vite proxy in development)
┌───────────────────────────────▼────────────────────────────────────────────────────┐
│ FastAPI app (app/main.py)                                                          │
│  middleware: request-id + timing + security headers + 5xx logging · CORS           │
│  api/v1 routers ──► core (auth deps, RBAC, rate limiter, structured errors)        │
│        │                                                                           │
│        ├─► services/  auth · kb stats · indexing worker · evaluation · analytics   │
│        │             · notifications · purge (keeps stores in sync)                │
│        └─► rag/       loader → cleaning → chunking → embeddings → vector_store     │
│                       retrievers (semantic · BM25 · hybrid RRF) → reranking        │
│                       context_builder → prompt_builder → llm (Groq) → citations    │
│                       pipeline (orchestration + execution trace) · evaluation      │
└───────┬───────────────────────────┬──────────────────────────────┬─────────────────┘
        │                           │                              │
┌───────▼────────┐        ┌─────────▼─────────┐          ┌─────────▼──────────┐
│ MongoDB        │        │ ChromaDB          │          │ Groq API (free)    │
│ users, docs,   │        │ persistent, local │          │ generation only    │
│ chunks, chats, │        │ cosine HNSW index │          │ (never embeddings) │
│ analytics,     │        │ vectors + metadata│          └────────────────────┘
│ GridFS files   │        └───────────────────┘
└────────────────┘        all-MiniLM-L6-v2 (ONNX Runtime) runs in-process on CPU   
```

## Backend layout (`backend/app`)

| Package | Responsibility |
|---|---|
| `config/` | `Settings` (pydantic-settings) loaded from `.env`; production validation refuses weak secrets / insecure cookies |
| `core/` | security (Argon2id, JWT, token hashing), dependencies (`CurrentUser`, `AdminUser`), rate limiter, exceptions + handlers |
| `database/` | Async PyMongo client, GridFS buckets, collection bootstrap with `$jsonSchema` validators and indexes |
| `models/` | Enums (roles, document/job states, retrieval modes) |
| `schemas/` | Pydantic request/response models for auth |
| `api/v1/` | Thin routers: validation, ownership checks, HTTP concerns |
| `services/` | Business logic that is not RAG-specific |
| `rag/` | Every RAG stage as an explicit, testable service |
| `middleware/` | Request context, security headers, API error accounting |
| `utils/` | Serialisation, ObjectId parsing, safe filenames, pagination, token estimate |

`repositories/` is intentionally thin: collection access is centralised through the async database handle and
ownership filters (`{"user_id": user["_id"], ...}`) are applied in one place per resource (`get_owned_*` helpers).

## Key design decisions

1. **RAG from scratch, not a black-box chain.** LangChain is used only for `RecursiveCharacterTextSplitter`.
   Retrieval, fusion, context packing, prompting, citation validation and tracing are plain Python services, so every
   stage can be inspected (Pipeline Explorer) and unit-tested.
2. **Two stores, one source of truth.** MongoDB holds metadata, chunk text and the original files (GridFS); ChromaDB holds
   vectors. Chunk ids are deterministic (`<document_id>:<chunk_index>`), so re-indexing is an idempotent replace.
   `services/purge.py` deletes from GridFS, Mongo and Chroma together. Because originals are in GridFS, the vector
   index can always be rebuilt (`scripts/rebuild_index.py`).
3. **Background indexing without Celery.** An asyncio queue feeds `MAX_CONCURRENT_INDEXING_JOBS` workers in the same
   process. Job state is persisted in `indexing_jobs`; on startup, jobs left `queued`/`running` are re-queued. CPU work
   (parsing, embedding, Chroma I/O) runs in threads so the event loop stays responsive.
4. **Groq only for generation.** Embeddings and search are local, so upload, indexing, search, chunk exploration,
   retrieval evaluation and analytics all keep working when Groq is unavailable or unconfigured.
5. **Honesty by construction.** If no passage passes the relevance threshold, the LLM is not called and the user is told the
   documents do not contain enough information. Missing metrics are `null` (rendered "N/A"), never 0. Token counts are
   provider-reported or explicitly labelled estimates.

## Security model

| Concern | Implementation |
|---|---|
| Passwords | Argon2id (`argon2-cffi`), transparent rehash on login, timing-equalised unknown-email path |
| Access tokens | HS256 JWT, 15 min, includes a `token_version` that is bumped on password change / disable → instant revocation |
| Refresh tokens | 48-byte random, stored as SHA-256 hash, rotated on every use, **reuse detection** revokes the whole token family; HttpOnly cookie scoped to `/api/v1/auth`; "remember me" controls persistence |
| CSRF | Refresh/logout require `X-CSRF-Token` matching a hash bound to that refresh session (works even when frontend and API are on different sites) |
| XSS | Access token kept in memory only; Markdown rendered without raw HTML and passed through `rehype-sanitize`; `javascript:` links stripped |
| Authorization | Every query filters by owner; foreign ids return 404; admin routes use `require_admin`; admins see aggregates only |
| Uploads | Extension allow-list, magic-byte sniffing, size limit, safe filenames, SHA-256 duplicate detection, per-user document cap |
| Prompt injection | Retrieved text is wrapped in `<source>` delimiters, delimiter look-alikes are neutralised, guardrails declare sources as untrusted data and are always appended (even to custom prompts), fabricated citation ids are removed |
| Data sent to Groq | Question, short history, top passages only — never credentials, tokens or keys |
| Rate limiting | Sliding-window limiter on auth (per IP) and RAG (per user) endpoints |
| Errors | Structured JSON; stack traces never returned; 5xx recorded in `system_logs` (TTL 30 days) |
| Headers | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` |

## Frontend layout (`frontend/src`)

| Folder | Content |
|---|---|
| `components/ui` | shadcn-style primitives built on Radix (button, dialog, select, tabs, tooltip, switch, slider…) |
| `components/common` | Page header, empty/error states, stat cards, pagination, status badges, KB picker, highlight |
| `components/charts` | Recharts wrappers using validated colour tokens (`--series-1..8`) for both themes |
| `components/markdown` | Sanitised Markdown + syntax highlighting + clickable `[S1]` citations |
| `layouts` | App shell (collapsible sidebar, top bar, notifications), auth layout, navigation config |
| `features` | Upload dialog, document table, KB form, chat stream reader & sources panel, trace view, auth forms |
| `pages` | 28 lazily-loaded route components (public, auth, app, admin) |
| `routes` | Router with `RequireAuth`, `RequireAdmin`, `GuestOnly` guards |
| `services/api.ts` | Axios instance, single-flight token refresh, error helpers, authenticated downloads |
| `store` | Zustand stores for auth and UI (theme, sidebar, unread count) |

## Memory model

| Component | Approach |
|---|---|
| Embeddings | `MiniLMEmbedder` (`rag/onnx_models.py`): ONNX export of all-MiniLM-L6-v2, lazily loaded once and shared; dynamic padding, batches of 8, 2 threads, ONNX memory arena disabled, inference serialised by a lock. Vectors match the original sentence-transformers model (reference-fixture test). |
| Reranker (optional) | `MiniLMCrossEncoder`: ONNX export from the model's official repository; candidate pool capped at `RERANK_MAX_CANDIDATES`; unloaded after `RERANKER_IDLE_UNLOAD_SECONDS` of inactivity. |
| Native math | `BLAS_THREADS=1` is applied in `app/__init__.py` before NumPy loads (OpenBLAS otherwise reserves ~225 MB on 8 cores). |
| Indexing | One job at a time; embed → store → release per batch; `MAX_CHUNKS_PER_DOCUMENT` limit with a clear error; `gc.collect()` after the queue drains. |
| Keyword search | BM25 inverted index (term postings as NumPy arrays, no chunk text) in an LRU cache with TTL; text fetched only for the top results. |
| Vector persistence | Embeddings are stored in MongoDB with each chunk; ChromaDB is rebuilt from them at startup by `services/vector_sync.py` (no re-embedding), so ephemeral hosts lose nothing. |
| Caches & pools | Answer cache: LRU + TTL. MongoDB pool: `maxPoolSize=10`. ChromaDB: LRU segment cache limited by `CHROMA_CACHE_LIMIT_MB`. |

Measured figures are in README → *Performance & memory*.

## Deployment

Live at https://context-iq-ai-eight.vercel.app. See [DEPLOYMENT.md](DEPLOYMENT.md). Vercel serves the SPA and proxies `/api/*` to a Render free web service (single
worker); MongoDB Atlas stores all data, original files and embeddings; Groq generates answers. Render's disk is
ephemeral, so the ChromaDB index is rebuilt from MongoDB at startup and models are prefetched during the build.
