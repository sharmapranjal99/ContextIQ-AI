"""ContextIQ AI backend package."""
import os
from pathlib import Path


def _blas_threads() -> str:
    """BLAS_THREADS from the environment or backend/.env (read early, before NumPy loads)."""
    if os.environ.get("BLAS_THREADS"):
        return os.environ["BLAS_THREADS"]
    env = Path(__file__).resolve().parents[1] / ".env"
    try:
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("BLAS_THREADS="):
                return line.split("=", 1)[1].split("#", 1)[0].strip() or "1"
    except OSError:
        pass
    return "1"


# Cap native math-library threads *before* NumPy/ONNX Runtime are imported. OpenBLAS
# otherwise reserves a large buffer per CPU core (measured: ~225 MB committed on an
# 8-core machine) although the matrix work here is small.
_blas = _blas_threads()
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")  # harmless Windows cache notice
for _var in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_var, _blas)
