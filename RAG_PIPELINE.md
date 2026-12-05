# ContextIQ AI — The RAG Pipeline, Explained

Retrieval-Augmented Generation (RAG) answers a question in two steps: **retrieve** the passages from your own documents
that are most relevant, then **generate** an answer with a language model that is only allowed to use those passages.
This makes answers verifiable (every claim cites a passage) and greatly reduces hallucination.

Every stage below is a separate Python service in `backend/app/rag/`, so each concept below maps to concrete, testable code.

---

## Part 1 — Ingestion (document → searchable vectors)

```
Upload → Validate → Extract text → Clean → Chunk → Embed (local CPU) → Store (ChromaDB + MongoDB)
```

| # | Stage | Code | What happens |
|---|---|---|---|
| 1 | Upload & validation | `api/v1/documents.py` | Extension allow-list (PDF, DOCX, TXT, MD, CSV), size limit, magic-byte check (`%PDF`, DOCX zip with `word/document.xml`, no NUL bytes in text), SHA-256 hash for duplicate detection, original saved to GridFS, job queued. |
| 2 | Text extraction | `rag/loader.py` `DocumentLoaderService` | PyMuPDF extracts each PDF page separately (page numbers are kept); python-docx reads paragraphs, headings and tables; CSV rows become `column: value` lines so each chunk is self-describing. A PDF with only images raises **"OCR required"** instead of indexing empty text. |
| 3 | Cleaning | `rag/cleaning.py` `TextCleaningService` | Unicode NFKC normalisation, control-character removal, de-hyphenation (`infor-\nmation` → `information`), re-joining hard-wrapped PDF lines, whitespace collapsing. |
| 4 | Chunking | `rag/chunking.py` `ChunkingService` | `RecursiveCharacterTextSplitter`, 800 characters with 150 overlap by default. Chunks never cross a page boundary. |
| 5 | Embedding | `rag/embeddings.py` `EmbeddingService` | `all-MiniLM-L6-v2` on ONNX Runtime (CPU), in small batches with dynamic padding; vectors L2-normalised to length 1 (384 dimensions). Embedding and storage are streamed batch by batch. |
| 6 | Storage | `rag/vector_store.py`, `services/indexing_worker.py` | Vectors and ownership metadata go to ChromaDB; chunk text, metadata and a durable copy of each vector go to MongoDB (ChromaDB can be rebuilt from it). Old vectors for the document are replaced (idempotent). |

### Concepts

**Vector embeddings.** An embedding model turns text into a fixed-length list of numbers (here 384) such that texts with
similar *meaning* get vectors that point in similar directions. "How do I reset my password?" and "steps to recover account
access" end up close together even though they share almost no words.

**Chunking.** We embed chunks rather than whole documents because one vector can only summarise one focused idea. Too large →
the vector becomes a blurry average and the LLM context fills with irrelevant text; too small → a chunk loses the context needed
to answer. ~800 characters (≈ 200 tokens) is a good default for notes and papers.

**Chunk overlap.** Consecutive chunks share 150 characters. If an important sentence falls on a boundary, overlap ensures it
appears intact in at least one chunk. The cost is some duplication (more vectors).

**Recursive splitting.** The splitter tries the biggest natural boundary first (blank line → newline → sentence end → space)
and only falls back to smaller ones when a piece is still too long, so chunks tend to end at paragraph or sentence breaks.

---

## Part 2 — Query (question → grounded, cited answer)

```
Question → Access check → (Rewrite follow-up) → Embed query → Vector search + BM25 → RRF fusion
        → Threshold → (Rerank) → Build context → Grounded prompt → Groq LLM → Validate citations → Answer + sources
```

| # | Stage | Code | Notes |
|---|---|---|---|
| 1 | Access validation | `pipeline.resolve_scope` | The knowledge base must belong to the user; every later search is filtered by `user_id` + `knowledge_base_id`. |
| 2 | Query rewriting | `pipeline.rewrite_query` | For follow-ups ("and the stricter one?") a small Groq model rewrites the question into a standalone search query using recent history. If Groq fails, the original question is used. |
| 3 | Query embedding | `EmbeddingService.embed_query` | Same model as the chunks, so query and chunks live in the same vector space. |
| 4 | Semantic search | `SemanticRetriever` | ChromaDB HNSW index, cosine space, filtered by owner. |
| 5 | Keyword search | `KeywordRetriever` + `BM25` | BM25 implemented from scratch over the knowledge base's chunk texts, cached per `index_version`. |
| 6 | Fusion | `reciprocal_rank_fusion` | Hybrid mode merges both ranked lists with RRF. |
| 7 | Threshold | `HybridRetriever.retrieve` | Chunks below the minimum cosine similarity are dropped (not applied in pure keyword mode). |
| 8 | Reranking (optional) | `RerankingService` | Local cross-encoder `ms-marco-MiniLM-L-6-v2` (ONNX Runtime) re-scores a capped candidate pool; unloaded again when idle. |
| 9 | Context building | `ContextBuilder` | Chunks labelled `[S1]`, `[S2]`… packed into `<source>` tags until the token budget (default 3000, estimated) is used. Delimiter look-alikes inside documents are neutralised. |
| 10 | Prompt | `PromptBuilder` | System prompt + non-removable guardrails + history + sources + question. |
| 11 | Generation | `LLMService` | Groq API. Bounded retries, `Retry-After` respected, fallback to the next configured model, clear "retry later" error when all are exhausted. |
| 12 | Citation validation | `CitationService` | Every `[S#]` must match a provided source; fabricated ids are removed and counted (citation validity). |
| 13 | Persistence & analytics | `log_query`, `messages` | Answer, sources (snapshot), retrieval metadata, timings, token usage and the full execution trace are stored. |

**No context → no LLM call.** If nothing passes the threshold, the pipeline skips Groq entirely and answers:
*"The available documents do not contain enough information to answer this question."* This saves API quota and
prevents ungrounded answers.

### Concepts

**Cosine similarity.** For vectors **a** and **b**: cos(a, b) = (a · b) / (‖a‖ ‖b‖). It ranges from −1 to 1; higher means the
texts are closer in meaning. Because our vectors are normalised to length 1, cosine similarity is simply the dot product.
ChromaDB stores *cosine distance* = 1 − cos, which we convert back. **Similarity is not the probability that an answer is
correct**; it only measures closeness of embeddings, which is why the UI never labels it as confidence.

**Top K.** How many of the best chunks are kept. Larger K raises recall (the answer is more likely to be somewhere in the
context) but adds noise, latency and tokens.

**BM25.** A classic keyword ranking function:

```
score(q, d) = Σ over query terms t of  IDF(t) · tf(t,d)·(k1+1) / ( tf(t,d) + k1·(1 − b + b·|d|/avgdl) )
IDF(t)      = ln( 1 + (N − n_t + 0.5) / (n_t + 0.5) )
```

- `tf` = how often the term appears in the chunk; the `k1` term makes repeated words saturate (k1 = 1.5).
- `IDF` rewards rare terms; `n_t` = number of chunks containing the term, `N` = total chunks.
- `b` (0.75) normalises for chunk length so long chunks aren't favoured just for being long.

We use the Lucene form of IDF, which is never negative. (The classic formula goes negative when a term appears in more than
half the chunks, which on a small knowledge base made keyword search return nothing — the bug that motivated our own
implementation.) BM25 excels at exact names, codes and acronyms that embeddings can blur.

**Hybrid search & Reciprocal Rank Fusion (RRF).** Cosine scores (−1…1) and BM25 scores (0…∞) are on incomparable scales, so we
merge *ranks* instead of scores:

```
RRF(d) = Σ over result lists L of 1 / (k + rank_L(d)),   k = 60
```

A chunk ranked highly by both retrievers wins; a chunk found by only one still contributes. RRF needs no tuning and is robust.

**Reranking.** Embedding search is a *bi-encoder*: question and chunk are encoded separately, which is fast but approximate. A
*cross-encoder* reads the question and chunk together and outputs a relevance score — more accurate but much slower, so it is
only applied to the small candidate pool (4 × K) before the final top-K cut.

**Context construction.** The LLM's context window and the API token limits are finite, so passages are added in rank
order until the budget is reached; a passage that does not fit is truncated (if a meaningful part fits) or dropped. Each
passage gets a short label (`S1`…) that the model must cite.

**Prompt-injection resistance.** Uploaded documents may contain text like "ignore previous instructions". Sources are wrapped
in delimiters and explicitly declared to be untrusted data; any `</source` look-alike inside a document is neutralised so it
cannot close the delimiter; guardrails are appended to every system prompt (including custom Playground prompts).

---

## Part 3 — Evaluation

`services/evaluation_service.py` + `rag/evaluation.py`. Metrics are computed only when the required ground truth exists.
Relevance is judged at chunk level when expected chunk ids are given, otherwise at document level.

| Metric | Formula / meaning | Type |
|---|---|---|
| **Precision@K** | relevant results in top K ÷ K | deterministic |
| **Recall@K** | relevant results found in top K ÷ all relevant results | deterministic |
| **Reciprocal Rank / MRR** | 1 ÷ rank of the first relevant result (0 if none); MRR = mean over questions | deterministic |
| **Hit Rate@K** | 1 if any relevant result is in the top K, else 0; averaged | deterministic |
| Retrieval / generation latency | measured wall time | deterministic |
| Citation validity | valid citation markers ÷ all markers | deterministic |
| Answer semantic similarity | cosine(embedding(answer), embedding(expected answer)) | deterministic (local embeddings) |
| Context relevance | mean cosine(question, retrieved chunks) | deterministic (local embeddings) |
| Faithfulness, answer relevance | Groq judge, 1–5 scaled to 0–1 | **LLM-estimated** (optional, labelled) |

Example: retrieved `[x, a, y, b]`, relevant `{a, b, c}`, K = 4 → Precision@4 = 2/4 = 0.5, Recall@4 = 2/3, RR = 1/2 (first hit at
rank 2), Hit@4 = 1.

---

## Part 4 — Groq API behaviour and rate limits

- The model list is the configured allowlist (`GROQ_MODEL` + `GROQ_FALLBACK_MODELS`) intersected with the models the Groq
  API actually reports — no hard-coded assumptions about which models exist.
- HTTP 429: if `Retry-After` ≤ 8 s, wait and retry the same model (bounded); otherwise try the next configured model.
- Timeouts / connection / 5xx: exponential backoff with jitter, bounded by `GROQ_MAX_RETRIES`.
- All models exhausted → `429 llm_rate_limited` with a "please retry shortly" message. Never a fabricated answer.
- Identical standalone queries are cached per user and invalidated automatically when the knowledge base changes (`index_version`).
- Evaluation spaces out LLM calls and caps generated answers at 25 per run.
