from fastapi import APIRouter

from app.config import settings
from app.database.mongo import mongo
from app.rag.embeddings import embedding_service
from app.rag.llm import llm_service
from app.rag.vector_store import vector_store
from app.services import vector_sync

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health():
    """Public liveness/readiness check (no sensitive details)."""
    try:
        await mongo.client.admin.command("ping")
        mongo_ok = True
    except Exception:
        mongo_ok = False
    chroma_ok = vector_store.heartbeat()
    return {
        "status": "ok" if mongo_ok and chroma_ok else "degraded",
        "app": settings.APP_NAME,
        "version": "1.0.0",
        "services": {"mongodb": mongo_ok, "vector_store": chroma_ok,
                     "embedding_model_loaded": embedding_service.is_loaded,
                     "groq_configured": llm_service.configured,
                     "vector_index": vector_sync.status.get("state")},
    }
