"""Lightweight ONNX Runtime models (no PyTorch).

Both models are loaded lazily, shared process-wide, and run with:
  * dynamic padding (pad each batch only to its longest input),
  * small batches,
  * ONNX Runtime's CPU memory arena disabled (memory is returned after each run),
  * a capped number of CPU threads,
  * a lock that serialises inference so concurrent requests cannot multiply peak memory.
"""
from __future__ import annotations

import logging
import os
import threading

import numpy as np

from app.config import settings

logger = logging.getLogger("contextiq.onnx")

MAX_TOKENS = 256  # all-MiniLM-L6-v2 / ms-marco-MiniLM-L-6-v2 sequence limit used by sentence-transformers


def _session(path: str):
    import onnxruntime as ort

    so = ort.SessionOptions()
    so.enable_cpu_mem_arena = False
    so.enable_mem_pattern = False
    so.intra_op_num_threads = max(1, settings.ONNX_THREADS)
    so.inter_op_num_threads = 1
    so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.log_severity_level = 3
    return ort.InferenceSession(path, sess_options=so, providers=["CPUExecutionProvider"])


def _tokenizer(path: str):
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(path)
    tok.enable_truncation(max_length=MAX_TOKENS)
    tok.enable_padding(pad_id=0, pad_token="[PAD]")  # dynamic: pad to the longest in the batch
    return tok


class MiniLMEmbedder:
    """sentence-transformers/all-MiniLM-L6-v2 exported to ONNX.

    Uses the ONNX model + tokenizer that ChromaDB downloads (~80 MB, cached once).
    Mean pooling over the attention mask + L2 normalisation — identical to the
    sentence-transformers pipeline, so vectors are interchangeable with ones created
    by the PyTorch model (verified by tests/fixtures/minilm_pytorch_reference.npz).
    """

    def __init__(self):
        from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2

        ef = ONNXMiniLM_L6_V2(preferred_providers=["CPUExecutionProvider"])
        if settings.MODEL_CACHE_DIR:
            ef.DOWNLOAD_PATH = os.path.join(settings.MODEL_CACHE_DIR, "chroma", "all-MiniLM-L6-v2")
        ef._download_model_if_not_exists()
        model_dir = os.path.join(ef.DOWNLOAD_PATH, ef.EXTRACTED_FOLDER_NAME)
        self.tokenizer = _tokenizer(os.path.join(model_dir, "tokenizer.json"))
        self.session = _session(os.path.join(model_dir, "model.onnx"))
        self.lock = threading.Lock()

    def __call__(self, texts: list[str], batch_size: int) -> np.ndarray:
        out = []
        for i in range(0, len(texts), batch_size):
            enc = self.tokenizer.encode_batch(texts[i:i + batch_size])
            ids = np.array([e.ids for e in enc], dtype=np.int64)
            mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
            with self.lock:
                hidden = self.session.run(None, {"input_ids": ids, "attention_mask": mask,
                                                 "token_type_ids": np.zeros_like(ids)})[0]
            m = mask[..., None].astype(np.float32)
            pooled = (hidden * m).sum(1) / np.clip(m.sum(1), 1e-9, None)
            norms = np.linalg.norm(pooled, axis=1, keepdims=True)
            out.append((pooled / np.where(norms == 0, 1, norms)).astype(np.float32))
            del hidden, m, pooled
        return np.concatenate(out) if out else np.zeros((0, 384), dtype=np.float32)


class MiniLMCrossEncoder:
    """cross-encoder/ms-marco-MiniLM-L-6-v2 using the ONNX export published in the
    model's official Hugging Face repository (downloaded once, ~90 MB)."""

    REPO = "cross-encoder/ms-marco-MiniLM-L-6-v2"

    def __init__(self, repo: str | None = None):
        from huggingface_hub import hf_hub_download

        repo = repo or self.REPO
        cache = os.path.join(settings.MODEL_CACHE_DIR, "huggingface") if settings.MODEL_CACHE_DIR else None
        self.tokenizer = _tokenizer(hf_hub_download(repo, "tokenizer.json", cache_dir=cache))
        self.session = _session(hf_hub_download(repo, "onnx/model.onnx", cache_dir=cache))
        self.input_names = {i.name for i in self.session.get_inputs()}
        self.lock = threading.Lock()

    def __call__(self, query: str, passages: list[str], batch_size: int = 8) -> np.ndarray:
        scores = []
        for i in range(0, len(passages), batch_size):
            enc = self.tokenizer.encode_batch([(query, p) for p in passages[i:i + batch_size]])
            feed = {"input_ids": np.array([e.ids for e in enc], dtype=np.int64),
                    "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64)}
            if "token_type_ids" in self.input_names:
                feed["token_type_ids"] = np.array([e.type_ids for e in enc], dtype=np.int64)
            with self.lock:
                logits = self.session.run(None, feed)[0]
            scores.append(logits.reshape(len(enc), -1)[:, 0])
        return np.concatenate(scores).astype(np.float32) if scores else np.zeros(0, np.float32)
