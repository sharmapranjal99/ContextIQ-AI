# ContextIQ AI — Intelligent Knowledge & Retrieval Platform

> **Your documents. Your knowledge. Grounded AI answers.**

**Live application: [context-iq-ai-eight.vercel.app](https://context-iq-ai-eight.vercel.app)** — create an account and
upload your own documents. *The API runs on a free instance that sleeps when idle; the first request after a quiet period
can take about a minute.*

ContextIQ AI is a knowledge platform built on **Retrieval-Augmented Generation (RAG)**. It indexes your documents,
embeds them on your own server, retrieves the most relevant passages with semantic, keyword or hybrid search, and
generates answers through the **Groq API** that cite verifiable sources. Every pipeline stage can also be inspected,
tuned, compared and evaluated.

---

## Contents

[Product showcase](#product-showcase) · 1. [Features](#features) · 2. [Tech stack](#technology-stack) · 3. [Architecture](#architecture) ·
4. [Installation (Windows)](#local-installation-windows--powershell) · 5. [Configuration](#environment-variables) ·
6. [Using the app](#using-the-app) · 7. [Testing](#running-tests) · 8. [Performance](#performance--memory) ·
9. [Troubleshooting](#troubleshooting) · 10. [Deployment](#deployment) · 11. [Service limits](#service-limits)

Further documentation: [ARCHITECTURE.md](ARCHITECTURE.md) · [RAG_PIPELINE.md](RAG_PIPELINE.md) ·
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) · [API_DOCUMENTATION.md](API_DOCUMENTATION.md) · [DEPLOYMENT.md](DEPLOYMENT.md)

---

## Product showcase

Screenshots of the live application with a sample *Renewable Energy Research* knowledge base.

| | |
|---|---|
| ![Landing page](docs/screenshots/01-landing-page.webp) | ![Dashboard](docs/screenshots/02-dashboard.webp) |
| **Landing page** | **Dashboard** — documents, chunks, queries, latency and token usage from real activity |
| ![Document details](docs/screenshots/03-document-management.webp) | ![AI chat with citations](docs/screenshots/04-ai-chat-citations.webp) |
| **Document management** — metadata, per-stage processing timings and page-aware chunks | **AI chat** — streamed, grounded answers with clickable `[S1]` citations and a sources panel showing cosine, BM25 and RRF scores |
| ![Hybrid search](docs/screenshots/05-hybrid-search.webp) | ![RAG evaluation](docs/screenshots/06-rag-evaluation.webp) |
| **Hybrid search** — semantic + keyword retrieval fused with RRF, with a latency breakdown and highlighted terms | **RAG evaluation** — Precision@K, Recall@K, MRR, hit rate and context relevance per question |

---

## Design principles

- **Private by default.** Parsing, embeddings and search run on the ContextIQ server. Only the question and the most
  relevant passages are sent to the Groq API to write an answer.
- **Grounded or silent.** Answers cite the passages they use; fabricated citations are removed; when nothing relevant is
  found, the assistant says the documents do not contain the answer instead of guessing (no LLM call is made).
- **Works without the LLM.** Upload, indexing, semantic/keyword/hybrid search, the chunk explorer, retrieval evaluation
  and analytics all work without a Groq key.
- **Honest metrics.** No seeded or synthetic data. Metrics with no observations show "N/A".
- **Lightweight.** One FastAPI process and one React SPA; ONNX Runtime on CPU instead of PyTorch; no GPU, Docker, Redis or
  task queue required.

## Features

**Knowledge management**
- Multiple isolated knowledge bases per user (create, edit, delete, search, filter, re-index, statistics)
- Upload PDF, DOCX, TXT, Markdown, CSV — drag & drop, multi-file, type + magic-byte + size validation, SHA-256 duplicate detection
- Live indexing progress (uploaded → extracting → chunking → embedding → indexed / failed with a readable reason), retry
- Background job queue with persisted state and automatic recovery after a restart
- Document details: metadata, extracted text, chunk list, original PDF preview, download, rename, delete
- Scanned (image-only) PDFs are reported as **"OCR required"** instead of being indexed empty

**RAG**
- Explicit pipeline services: loader → cleaning → chunking → embeddings → vector store → semantic / BM25 / hybrid (RRF)
  retrieval → optional cross-encoder reranking → context builder → prompt builder → Groq LLM → citation validation
- Follow-up question rewriting, token-budgeted context, prompt-injection hardening, fabricated citations removed
- Real execution traces with per-stage timings for every query

**AI tools**
- **AI Chat** — streaming (SSE), stop, regenerate, copy, Markdown + code highlighting, clickable `[S1]` citations,
  sources panel (document, page, excerpt, scores), feedback 👍/👎, bookmarks, export (Markdown/JSON), suggested questions,
  conversation sidebar with search/rename/delete
- **Semantic Search** — no LLM; semantic, keyword and hybrid modes; Top-K, threshold, document filter, reranking; separate
  cosine / BM25 / RRF scores with explanations; highlighted excerpts; latency breakdown
- **RAG Playground** — tune retrieval & generation (model, temperature, max tokens, system prompt), inspect the rewritten
  query, retrieved chunks, constructed context, trace, token usage; **with vs. without RAG** side-by-side comparison;
  **experiment indexes** that re-chunk a knowledge base with different chunk size/overlap

**Developer tools**
- **Pipeline Explorer** — interactive ingestion and query flow diagrams populated with real timings
- **Chunk & Embedding Explorer** — search/filter chunks, inspect all 384 embedding values, find similar chunks, 2-D PCA map
- **RAG Evaluation** — datasets (manual or CSV/JSON import), Precision@K, Recall@K, MRR, Hit Rate@K, latency, citation
  validity, answer similarity, context relevance, optional LLM-judged faithfulness (clearly labelled), run comparison, CSV export

**Activity & account**
- Dashboard and Analytics built from real events (MongoDB aggregations): query volume, latency, similarity, modes, models,
  tokens, failures, feedback, top documents, CSV export, date/KB/model filters
- Chat history, bookmarks with notes, notifications (dropdown + page), profile (avatar, stats, change password, delete
  account), settings stored in MongoDB (theme, defaults, chat/notification/privacy preferences, data export)
- **Admin area** (role-protected): system stats, user management (enable/disable, roles, typed confirmation), system
  health, failed jobs, activity log — admins never see document contents or conversations

**UI/UX** — dark mode by default + light mode, collapsible sidebar, responsive (mobile/tablet/desktop), skeletons, toasts,
confirmation dialogs, tooltips, empty states, accessible forms (labels, `aria-invalid`, keyboard navigation, skip link),
custom SVG logo, lazy-loaded routes.

## Technology stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite 8, TypeScript, Tailwind CSS 4, shadcn-style components on Radix UI, Framer Motion, Lucide, React Router 7, Axios, Zustand, Recharts, React Hook Form + Zod, React Markdown (+ GFM, sanitize, highlight.js) |
| Backend | Python 3.13, FastAPI, Uvicorn, Pydantic v2, PyMongo Async, PyJWT, Argon2id, Server-Sent Events |
| Data | MongoDB Community (GridFS for originals), ChromaDB (persistent, cosine) |
| AI / RAG | `all-MiniLM-L6-v2` embeddings (384-d) on ONNX Runtime (CPU), custom BM25, Reciprocal Rank Fusion, ONNX cross-encoder `ms-marco-MiniLM-L-6-v2`, LangChain text splitter, PyMuPDF, python-docx, NumPy, Groq Python SDK |
| Testing | pytest + pytest-asyncio (Groq mocked), Vitest + Testing Library |

## Architecture

```
React SPA ──/api/v1──► FastAPI ──► services/ + rag/ ──► MongoDB (data, chunks, GridFS)
   ▲  SSE stream          │                          └──► ChromaDB (vectors)
   └──────────────────────┘        local CPU embeddings ──► Groq API (generation only)  
```

**Ingestion:** Upload → validate → extract (page-aware) → clean → chunk (800/150) → embed locally → ChromaDB + MongoDB.
**Query:** Question → ownership check → (rewrite follow-up) → embed → vector search + BM25 → RRF → threshold →
(rerank) → context (token budget) → grounded prompt → Groq → citation validation → answer + sources + trace.

Details: [ARCHITECTURE.md](ARCHITECTURE.md) and [RAG_PIPELINE.md](RAG_PIPELINE.md) (includes the maths of cosine
similarity, BM25, RRF, reranking, Precision@K, Recall@K and MRR). Database design: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).
All 87 API operations: [API_DOCUMENTATION.md](API_DOCUMENTATION.md) and live Swagger UI at `/docs` (development only).

## Folder structure

```
ContextIQ/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, lifespan (DB, worker), middleware, routers
│   │   ├── api/v1/              # auth, knowledge_bases, documents, chunks(+jobs), rag, conversations,
│   │   │                        # analytics, evaluation, profile(+settings), admin, health
│   │   ├── config/settings.py   # environment configuration + production validation
│   │   ├── core/                # security, deps (auth/RBAC), rate limiter, exceptions
│   │   ├── database/mongo.py    # connection, validators, indexes, GridFS
│   │   ├── middleware/          # request id, timing, security headers, error accounting
│   │   ├── models/enums.py
│   │   ├── rag/                 # loader, cleaning, chunking, embeddings, vector_store, retrievers,
│   │   │                        # reranking, context_builder, prompt_builder, llm, citations,
│   │   │                        # evaluation, pipeline
│   │   ├── repositories/        # ownership-scoped lookups
│   │   ├── schemas/             # auth request/response models
│   │   ├── services/            # auth, indexing worker, evaluation, analytics, notifications, purge…
│   │   └── utils/
│   ├── scripts/                 # create_admin.py, rebuild_index.py, prefetch_models.py
│   ├── tests/                   # 81 pytest tests
│   ├── requirements.txt         # pinned runtime dependencies (no PyTorch)
│   ├── requirements-dev.txt     # + pytest, ruff
│   ├── .env.example · .env.production.example
├── docs/screenshots/            # product screenshots used in this README
├── frontend/
│   ├── src/{components,features,hooks,layouts,pages,routes,services,store,types,utils,test}
│   ├── package.json · vite.config.ts · .env.example
├── render.yaml                  # Render Blueprint (backend)
├── README.md · DEPLOYMENT.md · ARCHITECTURE.md · RAG_PIPELINE.md · DATABASE_SCHEMA.md · API_DOCUMENTATION.md
```

## Local installation (Windows + PowerShell)

### Prerequisites (all free)

- **Python 3.12+** (tested on 3.13) · **Node.js 20+** (tested on 24) · **Git**
- **MongoDB Community Server** — download the MSI from mongodb.com/try/download/community and install it "as a
  Service". Check it is running: `Get-Service MongoDB` → `Running`. (Optional: MongoDB Compass / mongosh.)
- ~1 GB free disk (Python packages + ~170 MB of models downloaded on first use). 4 GB RAM is enough; no GPU needed.

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # if blocked: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
python -m pip install --upgrade pip
pip install -r requirements.txt        # add -r requirements-dev.txt to run the tests
Copy-Item .env.example .env
# generate a JWT secret and paste it into .env as JWT_SECRET_KEY
python -c "import secrets; print(secrets.token_urlsafe(64))"
uvicorn app.main:app --reload --port 8000
```

The API runs at **http://127.0.0.1:8000** (Swagger: http://127.0.0.1:8000/docs). On first use the embedding model
(~90 MB) is downloaded once from Hugging Face and cached.

### 2. Frontend (second terminal)

```powershell
cd frontend
npm install
Copy-Item .env.example .env            # VITE_API_BASE_URL=/api/v1 (Vite proxies to :8000)
npm run dev
```

Open **http://localhost:5173**.

### 3. Groq API key (needed for AI answers)

1. Sign in at **console.groq.com** (free, no credit card) → *API Keys* → *Create API Key*.
2. Put it in `backend/.env`: `GROQ_API_KEY=gsk_...` and restart the backend.
3. `GROQ_MODEL` / `GROQ_FALLBACK_MODELS` list the free models to use. Defaults (verified on 2026-12-05 against Groq's
   live model API and docs): `openai/gpt-oss-120b` (primary), `openai/gpt-oss-20b` (fallback, follow-up rewriting and
   suggestions) — both *production* models. Preview models are deliberately not used. These are reasoning models, so
   `GROQ_REASONING_EFFORT=low` keeps hidden reasoning tokens (which count toward `max_tokens` and the per-minute token
   limit) small. The app intersects the allowlist with the models Groq actually reports, so if a model
   is retired it is simply shown as unavailable. Check the current model list and your
   limits at console.groq.com (Docs → Models, Settings → Limits).

The key stays on the server; it is never sent to the browser.

### 4. Create the first admin (optional)

There are no default credentials. From `backend` with the venv active:

```powershell
python -m scripts.create_admin --email you@example.com --name "Your Name"   # prompts for the password
python -m scripts.create_admin --email existing@example.com --promote       # promote an existing user
```

## Environment variables

**Backend (`backend/.env`)** — see `.env.example` for every option.

| Variable | Default | Purpose |
|---|---|---|
| `APP_ENV` | `development` | `development` / `test` / `production` (production refuses weak secrets & insecure cookies) |
| `MONGODB_URI`, `MONGODB_DATABASE` | `mongodb://127.0.0.1:27017`, `contextiq_ai` | MongoDB connection |
| `JWT_SECRET_KEY` | — | ≥ 32 random characters |
| `ACCESS_TOKEN_EXPIRE_MINUTES`, `REFRESH_TOKEN_EXPIRE_DAYS` | `15`, `7` | token lifetimes |
| `COOKIE_SECURE`, `COOKIE_SAMESITE` | `false`, `lax` | `true` + `none` when frontend and API are on different HTTPS sites |
| `GROQ_API_KEY` | empty | Groq API key (generation only; never sent to the browser) |
| `GROQ_MODEL`, `GROQ_FALLBACK_MODELS`, `GROQ_REWRITE_MODEL` | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `openai/gpt-oss-20b` | free-model allowlist |
| `GROQ_REASONING_EFFORT` | `low` | effort for reasoning models (`low`/`medium`/`high`) |
| `EMBEDDING_MODEL`, `EMBEDDING_BATCH_SIZE`, `ONNX_THREADS` | `sentence-transformers/all-MiniLM-L6-v2`, `8`, `2` | local embeddings (ONNX Runtime) |
| `BLAS_THREADS` | `1` | NumPy/OpenBLAS threads (1 avoids large per-core buffers) |
| `RERANK_MAX_CANDIDATES`, `RERANKER_IDLE_UNLOAD_SECONDS` | `20`, `300` | optional reranker: candidate cap and idle unload |
| `CHROMA_CACHE_LIMIT_MB`, `MONGODB_MAX_POOL_SIZE` | `64`, `10` | vector-index segment cache and DB connection pool |
| `MAX_CHUNKS_PER_DOCUMENT` | `2000` | documents above this are rejected with a clear message |
| `RESPONSE_CACHE_SIZE`, `RESPONSE_CACHE_TTL_SECONDS` | `64`, `1800` | answer cache for identical standalone questions |
| `CHROMA_PERSIST_DIRECTORY` | `./data/chroma` | local vector store |
| `CHROMA_SERVER_HOST`, `CHROMA_SERVER_PORT` | empty, `8001` | use a self-hosted Chroma server instead |
| `FRONTEND_URL`, `CORS_ORIGINS` | `http://localhost:5173` | links in emails, allowed origins |
| `MAX_UPLOAD_SIZE_MB`, `MAX_FILES_PER_UPLOAD`, `MAX_DOCUMENTS_PER_USER` | `20`, `10`, `200` | upload limits |
| `MAX_CONCURRENT_INDEXING_JOBS` | `1` | background workers |
| `DEFAULT_CHUNK_SIZE`, `DEFAULT_CHUNK_OVERLAP` | `800`, `150` | chunking |
| `DEFAULT_TOP_K`, `DEFAULT_SIMILARITY_THRESHOLD` | `5`, `0.25` | retrieval |
| `MAX_CONTEXT_TOKENS`, `MAX_OUTPUT_TOKENS` | `3000`, `1024` | token budgets |
| `QUERY_RATE_LIMIT_PER_MINUTE`, `AUTH_RATE_LIMIT_PER_MINUTE` | `20`, `10` | rate limits |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_USE_TLS` | empty | optional password-reset email (e.g. a Gmail app password) |

**Frontend (`frontend/.env`)**: `VITE_API_BASE_URL` — `/api/v1` in development (proxied), the full API URL in production.

Without SMTP, "Forgot password" honestly reports that email delivery is unavailable. In `development` only, the reset link
is printed to the backend console (never returned by the API).

## Using the app

1. **Sign up**, then create a **knowledge base** (Overview → *Create Knowledge Base*).
2. **Upload documents** (drag & drop). Watch them move through extraction → chunking → embedding → indexed; you'll get a notification.
3. **Search** (Semantic Search) to compare semantic, keyword and hybrid retrieval — no API key needed.
4. **Chat** (AI Chat): choose the knowledge base and ask. Click `[S1]` to see the exact passage; use 👍/👎, bookmark, export.
5. **Experiment** in the RAG Playground: change Top-K, threshold, mode, reranking, prompt; run *with vs. without RAG*;
   build an experiment index with different chunk size/overlap and compare.
6. **Inspect** chunks/embeddings (Chunk Explorer) and real pipeline traces (Pipeline Explorer).
7. **Evaluate**: RAG Evaluation → *New dataset* (or *Import* a CSV with columns `question, expected_answer,
   expected_document, expected_chunk_ids`) → *Run evaluation*. Retrieval metrics need an expected document or chunk ids;
   answer metrics need generation enabled (Groq).

## Running tests

```powershell
# backend — uses an isolated database (contextiq_ai_test) and a temp Chroma dir; Groq is mocked
cd backend; .\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
python -m pytest -q

# frontend
cd frontend
npm test            # Vitest + Testing Library
npm run typecheck   # tsc
npm run build       # production build
```

Test coverage: authentication and sessions, authorization and cross-user isolation, document validation and indexing,
extraction, chunking, ONNX embeddings (checked against reference vectors from the original sentence-transformers model),
compatibility of previously stored vectors, BM25/hybrid retrieval, reranking, prompts and citations, streaming chat,
Groq error and rate-limit handling (mocked), evaluation metrics, analytics, admin, and frontend forms, routing and
Markdown sanitisation.

## Performance & memory

The backend runs as a **single process** (`uvicorn --workers 1`) with:
- ONNX Runtime embeddings and reranking (no PyTorch), loaded lazily and shared by all requests;
- dynamic padding, batches of 8, 2 inference threads, no ONNX memory arena, serialised inference;
- NumPy/OpenBLAS capped at 1 thread (otherwise ~225 MB is reserved on an 8-core CPU);
- streamed indexing (embed → store → release per batch), one indexing job at a time, `MAX_CHUNKS_PER_DOCUMENT`;
- bounded LRU caches with expiry (BM25 indexes keep term statistics only, never chunk text);
- the optional reranker is unloaded after `RERANKER_IDLE_UNLOAD_SECONDS` of inactivity;
- frontend: lazy-loaded routes, separate chart/Markdown chunks, polling only while work is in progress and the tab is visible.

**Measured** on Windows 11 (8 GB RAM), whole backend process, sampled every 200 ms with `psutil`. *Working set* = resident
RAM (RSS equivalent); *private bytes* = committed memory. Workload: a 450-chunk text document plus PDF/MD/CSV files,
20 searches across all modes, 2 live Groq chat answers, 5 reranked searches.

| Phase | Working set (avg / peak) | Private bytes (avg / peak) |
|---|---|---|
| Idle after start | 114 / 173 MB | 91 / 155 MB |
| Indexing 450 chunks (incl. model load) | 269 / 290 MB | 238 / 262 MB |
| RAG queries (search + live Groq answers) | 295 / 296 MB | 265 / 265 MB |
| Reranking enabled (second model loaded) | 374 / 424 MB | 344 / 397 MB |
| After the reranker idle-unloads | 267 MB | 231 MB |

Indexing throughput: ~450 chunks in ~26 s on a laptop CPU. Linux RSS will differ from Windows working-set figures; measure on
the target host before relying on these numbers.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ServerSelectionTimeoutError` / health shows MongoDB down | Start the service: `Start-Service MongoDB` (admin PowerShell) and check `MONGODB_URI`. |
| `Activate.ps1 cannot be loaded` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| First upload is slow | The embedding model downloads once (~80 MB) and loads on first use; later uploads are faster. |
| "Groq API key is not configured" | Add `GROQ_API_KEY` to `backend/.env` and restart. Search still works without it. |
| "All configured Groq models have reached their rate limits" | The API rate limit was reached; wait a minute (or until the daily reset). |
| "Model … unavailable" | The model was retired by Groq; update `GROQ_MODEL` / `GROQ_FALLBACK_MODELS` with current free models. |
| PDF fails with "OCR required" | The PDF is scanned images only. Export a text-based PDF or upload a text version. |
| Answer says documents lack information | Nothing passed the similarity threshold — lower it (chat ⚙ menu / Playground) or add documents. |
| Frontend shows "Cannot reach the server" | Backend not running on :8000, or `VITE_API_BASE_URL` is wrong. |
| Reranking is slow the first time | The cross-encoder (~90 MB) downloads on first use and reloads after being idle-unloaded. |
| AI answer arrives before you can press Stop | Groq is very fast (~1 s for long answers); Stop works whenever generation is still streaming. |
| Code changes not picked up with `--reload` on Windows | Occasionally the reloader stops but its worker keeps serving old code. Stop the server (Ctrl+C; if port 8000 stays busy, end the leftover `python.exe` in Task Manager) and start it again. |
| Vectors lost / moved machines | Restored automatically from MongoDB at startup; or run `python -m scripts.rebuild_index` (`--reembed` recomputes them from the original files). |

## Deployment

Live at **https://context-iq-ai-eight.vercel.app** (frontend on Vercel, API on Render, data in MongoDB Atlas).
Step-by-step instructions to deploy your own instance: **[DEPLOYMENT.md](DEPLOYMENT.md)** (GitHub → MongoDB Atlas → Render → Vercel).

| Part | Service | Configuration in the repository |
|---|---|---|
| Frontend | Vercel | `frontend/vercel.json`: SPA fallback, security headers, and a `/api/*` proxy to the backend so the API is same-origin (first-party cookies, no CORS) |
| Backend | Render web service | `render.yaml` (Blueprint): Python 3.13.9, single worker, `/api/v1/health` health check, models prefetched at build, secrets entered in the dashboard |
| Database | MongoDB Atlas | `MONGODB_URI`; collections and indexes are created on first start; the database starts empty |
| LLM | Groq API | `GROQ_API_KEY` (server-side only) |

**Vector persistence on hosts with an ephemeral disk.** MongoDB is the durable source of truth for embeddings (each
chunk stores its 384-dimension vector, ~1.5 KB). The local ChromaDB index is rebuilt from MongoDB in the background at
startup — no re-embedding and no data loss when the host restarts or sleeps. See
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md#consistency-rules).

**Production safeguards.** With `APP_ENV=production` the server refuses weak JWT secrets, insecure cookies and
`http://`/wildcard CORS origins; API docs are off; responses are `no-store`; HSTS is set; client IPs for rate limiting
are taken from `X-Forwarded-For` according to `TRUSTED_PROXY_HOPS`. Template: `backend/.env.production.example`.

## Service limits

- **Groq API:** per-minute and per-day request/token limits depend on your plan and model and change over time. The
  rate-limit headers for `openai/gpt-oss-120b` on a free plan reported **1,000 requests/day and 8,000 tokens/minute**
  (2026-12-05); one grounded answer uses ~500–800 tokens. ContextIQ retries briefly, falls back to the next configured
  model, and otherwise asks you to retry later. Identical questions are answered from cache.
- **OCR:** scanned (image-only) PDFs are rejected with an explanation; text-based PDFs are required.
- **Documents:** up to 20 MB per file and `MAX_CHUNKS_PER_DOCUMENT` chunks per document; larger files should be split.
- **Single process:** the rate limiter and caches are in memory, so they reset when the server restarts.
- **Token counts** shown before generation are estimates (~4 characters/token); after generation they are reported by Groq.
