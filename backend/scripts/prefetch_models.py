"""Download the ONNX embedding and reranker models ahead of time.

Run during a deployment build so models ship with the app instead of being downloaded
after every restart on hosts with an ephemeral disk. Set MODEL_CACHE_DIR (e.g.
`.model-cache`) for both the build and the running service.

Usage (from the backend folder):
    python -m scripts.prefetch_models
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402
from app.rag.onnx_models import MiniLMCrossEncoder, MiniLMEmbedder  # noqa: E402


def main() -> int:
    print("Model cache:", settings.MODEL_CACHE_DIR or "(default per-user cache)")
    for name, cls in (("embedding model", MiniLMEmbedder), ("reranker", MiniLMCrossEncoder)):
        start = time.perf_counter()
        model = cls()  # downloads if missing, then loads once to validate the files
        del model
        print(f"OK {name} ({time.perf_counter() - start:.1f}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
