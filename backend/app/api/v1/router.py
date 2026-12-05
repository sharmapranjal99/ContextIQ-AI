from fastapi import APIRouter

from app.api.v1 import (admin, analytics, auth, chunks, conversations, documents, evaluation,
                        health, knowledge_bases, profile, rag)

api_router = APIRouter()
for module in (health, auth, knowledge_bases, documents, chunks, rag, conversations, analytics,
               evaluation, profile, admin):
    api_router.include_router(module.router)
