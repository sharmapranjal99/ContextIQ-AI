"""ContextIQ AI — FastAPI application entry point."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_router
from app.config import settings
from app.core.exceptions import register_exception_handlers
from app.database import mongo as mongo_db
from app.middleware.request_context import RequestContextMiddleware
from app.services.evaluation_service import fail_interrupted_runs
from app.services.indexing_worker import worker
from app.services.vector_sync import sync_vectors

logging.basicConfig(level=settings.LOG_LEVEL,
                    format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("contextiq")


async def _startup_background(db) -> None:
    """Restore the vector index from MongoDB, then start the indexing worker.
    Runs after the port is bound, so hosts' health checks pass while it works."""
    await sync_vectors(db)
    await worker.start()


@asynccontextmanager
async def lifespan(_: FastAPI):
    db = await mongo_db.connect()
    await fail_interrupted_runs(db)
    startup = asyncio.create_task(_startup_background(db), name="startup-sync")
    logger.info("ContextIQ AI started (env=%s, groq_configured=%s)",
                settings.APP_ENV, settings.groq_configured)
    try:
        yield
    finally:
        startup.cancel()
        await worker.stop()
        await mongo_db.close()


def create_app() -> FastAPI:
    app = FastAPI(
        title="ContextIQ AI API",
        description="Intelligent Knowledge & Retrieval Platform — grounded RAG answers "
                    "with verifiable citations.",
        version="1.0.0",
        lifespan=lifespan,
        docs_url="/docs" if settings.api_docs_enabled else None,
        redoc_url="/redoc" if settings.api_docs_enabled else None,
        openapi_url=f"{settings.API_PREFIX}/openapi.json" if settings.api_docs_enabled else None,
    )
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Request-ID"],
        expose_headers=["X-Request-ID", "X-Response-Time-ms", "Content-Disposition"],
    )
    register_exception_handlers(app)
    app.include_router(api_router, prefix=settings.API_PREFIX)

    @app.get("/", include_in_schema=False)
    async def root():
        return {"name": settings.APP_NAME, "health": f"{settings.API_PREFIX}/health",
                **({"docs": "/docs"} if settings.api_docs_enabled else {})}

    return app


app = create_app()
