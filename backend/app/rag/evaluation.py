"""RAGEvaluationService metrics — deterministic, pure-Python IR metrics.

Relevance is judged at chunk level when expected chunk ids are provided, otherwise
at document level when an expected source document is provided. If neither exists,
retrieval metrics are NOT computed (returned as None) rather than guessed.
"""
from __future__ import annotations


def precision_at_k(retrieved: list[str], relevant: set[str], k: int) -> float:
    """Fraction of the top-k results that are relevant."""
    if k <= 0:
        return 0.0
    top = retrieved[:k]
    return sum(1 for r in top if r in relevant) / k


def recall_at_k(retrieved: list[str], relevant: set[str], k: int) -> float | None:
    """Fraction of all relevant items that appear in the top-k results."""
    if not relevant:
        return None
    found = {r for r in retrieved[:k] if r in relevant}
    return len(found) / len(relevant)


def reciprocal_rank(retrieved: list[str], relevant: set[str]) -> float:
    """1 / rank of the first relevant result (0 if none). MRR = mean over questions."""
    for i, r in enumerate(retrieved, start=1):
        if r in relevant:
            return 1.0 / i
    return 0.0


def hit_at_k(retrieved: list[str], relevant: set[str], k: int) -> float:
    """1.0 if at least one relevant item is in the top-k, else 0.0."""
    return 1.0 if any(r in relevant for r in retrieved[:k]) else 0.0


def retrieval_metrics(retrieved_chunk_ids: list[str], retrieved_doc_ids: list[str],
                      expected_chunk_ids: list[str] | None,
                      expected_document_ids: list[str] | None, k: int) -> dict:
    if expected_chunk_ids:
        level, retrieved, relevant = "chunk", retrieved_chunk_ids, set(expected_chunk_ids)
    elif expected_document_ids:
        level, relevant = "document", set(expected_document_ids)
        # one relevant "hit" per retrieved position; dedupe for recall
        retrieved = retrieved_doc_ids
    else:
        return {"relevance_level": None, "precision_at_k": None, "recall_at_k": None,
                "reciprocal_rank": None, "hit_at_k": None}
    if level == "document":
        # recall at document level: share of expected docs that appear in top-k
        rec = len({d for d in retrieved[:k] if d in relevant}) / len(relevant)
    else:
        rec = recall_at_k(retrieved, relevant, k)
    return {
        "relevance_level": level,
        "precision_at_k": precision_at_k(retrieved, relevant, k),
        "recall_at_k": rec,
        "reciprocal_rank": reciprocal_rank(retrieved, relevant),
        "hit_at_k": hit_at_k(retrieved, relevant, k),
    }


def mean(values: list[float | None]) -> float | None:
    vals = [v for v in values if v is not None]
    return sum(vals) / len(vals) if vals else None
