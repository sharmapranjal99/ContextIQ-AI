"""MongoDB connection, collection bootstrap, JSON-schema validators and indexes."""
from __future__ import annotations

import logging

from gridfs import AsyncGridFSBucket
from pymongo import ASCENDING, DESCENDING, AsyncMongoClient, IndexModel
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import CollectionInvalid

from app.config import settings

logger = logging.getLogger("contextiq.db")

COLLECTIONS = [
    "users", "refresh_tokens", "password_reset_tokens", "knowledge_bases", "documents",
    "document_chunks", "indexing_jobs", "conversations", "messages", "query_logs",
    "feedback", "bookmarks", "notifications", "user_settings", "evaluation_datasets",
    "evaluation_runs", "evaluation_results", "system_logs", "index_experiments",
    "experiment_chunks",
]

_DT = {"bsonType": "date"}
_OID = {"bsonType": "objectId"}
_STR = {"bsonType": "string"}

VALIDATORS: dict[str, dict] = {
    "users": {"$jsonSchema": {
        "bsonType": "object",
        "required": ["email", "full_name", "password_hash", "role", "is_active", "created_at"],
        "properties": {
            "email": {"bsonType": "string", "pattern": "^[^@\\s]+@[^@\\s]+$"},
            "full_name": {"bsonType": "string", "minLength": 1, "maxLength": 100},
            "password_hash": _STR,
            "role": {"enum": ["user", "admin"]},
            "is_active": {"bsonType": "bool"},
            "created_at": _DT,
        }}},
    "knowledge_bases": {"$jsonSchema": {
        "bsonType": "object",
        "required": ["user_id", "name", "created_at"],
        "properties": {"user_id": _OID, "name": {"bsonType": "string", "minLength": 1,
                                                  "maxLength": 120}, "created_at": _DT}}},
    "documents": {"$jsonSchema": {
        "bsonType": "object",
        "required": ["user_id", "knowledge_base_id", "file_name", "file_hash", "status",
                     "created_at"],
        "properties": {
            "user_id": _OID, "knowledge_base_id": _OID, "file_name": _STR, "file_hash": _STR,
            "status": {"enum": ["uploaded", "processing", "chunking", "embedding", "indexed",
                                "failed"]},
            "created_at": _DT}}},
    "document_chunks": {"$jsonSchema": {
        "bsonType": "object",
        "required": ["chunk_id", "user_id", "knowledge_base_id", "document_id", "text",
                     "chunk_index"],
        "properties": {"chunk_id": _STR, "user_id": _OID, "knowledge_base_id": _OID,
                       "document_id": _OID, "text": _STR, "chunk_index": {"bsonType": "int"}}}},
    "messages": {"$jsonSchema": {
        "bsonType": "object",
        "required": ["conversation_id", "user_id", "role", "content", "created_at"],
        "properties": {"conversation_id": _OID, "user_id": _OID,
                       "role": {"enum": ["user", "assistant"]}, "content": _STR,
                       "created_at": _DT}}},
}

INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("email", ASCENDING)], unique=True, name="uniq_email")],
    "refresh_tokens": [
        IndexModel([("token_hash", ASCENDING)], unique=True),
        IndexModel([("user_id", ASCENDING)]),
        IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_expires"),
    ],
    "password_reset_tokens": [
        IndexModel([("token_hash", ASCENDING)], unique=True),
        IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_expires"),
    ],
    "knowledge_bases": [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)]),
        IndexModel([("user_id", ASCENDING), ("name", ASCENDING)], unique=True,
                   name="uniq_owner_name"),
    ],
    "documents": [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)]),
        IndexModel([("knowledge_base_id", ASCENDING), ("status", ASCENDING)]),
        IndexModel([("user_id", ASCENDING), ("knowledge_base_id", ASCENDING),
                    ("file_hash", ASCENDING)], unique=True, name="uniq_hash_per_kb"),
    ],
    "document_chunks": [
        IndexModel([("chunk_id", ASCENDING)], unique=True),
        IndexModel([("document_id", ASCENDING), ("chunk_index", ASCENDING)]),
        IndexModel([("user_id", ASCENDING), ("knowledge_base_id", ASCENDING)]),
    ],
    "experiment_chunks": [
        IndexModel([("experiment_id", ASCENDING), ("chunk_index", ASCENDING)]),
        IndexModel([("chunk_id", ASCENDING)], unique=True),
    ],
    "index_experiments": [IndexModel([("user_id", ASCENDING), ("knowledge_base_id", ASCENDING)])],
    "indexing_jobs": [
        IndexModel([("status", ASCENDING), ("created_at", ASCENDING)]),
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)]),
        IndexModel([("document_id", ASCENDING)]),
    ],
    "conversations": [IndexModel([("user_id", ASCENDING), ("updated_at", DESCENDING)])],
    "messages": [IndexModel([("conversation_id", ASCENDING), ("created_at", ASCENDING)]),
                 IndexModel([("user_id", ASCENDING)])],
    "query_logs": [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)]),
        IndexModel([("created_at", DESCENDING)]),
    ],
    "feedback": [IndexModel([("user_id", ASCENDING), ("message_id", ASCENDING)], unique=True)],
    "bookmarks": [IndexModel([("user_id", ASCENDING), ("message_id", ASCENDING)], unique=True),
                  IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)])],
    "notifications": [IndexModel([("user_id", ASCENDING), ("read", ASCENDING),
                                  ("created_at", DESCENDING)])],
    "user_settings": [IndexModel([("user_id", ASCENDING)], unique=True)],
    "evaluation_datasets": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)])],
    "evaluation_runs": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)]),
                        IndexModel([("dataset_id", ASCENDING)])],
    "evaluation_results": [IndexModel([("run_id", ASCENDING)])],
    "system_logs": [
        IndexModel([("created_at", DESCENDING)]),
        IndexModel([("level", ASCENDING), ("created_at", DESCENDING)]),
        # keep system logs for 30 days
        IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_expires"),
    ],
}


class Mongo:
    client: AsyncMongoClient | None = None
    db: AsyncDatabase | None = None
    files: AsyncGridFSBucket | None = None
    avatars: AsyncGridFSBucket | None = None


mongo = Mongo()


async def connect(uri: str | None = None, database: str | None = None) -> AsyncDatabase:
    mongo.client = AsyncMongoClient(uri or settings.MONGODB_URI, tz_aware=True,
                                    serverSelectionTimeoutMS=5000, appname="contextiq-ai",
                                    maxPoolSize=settings.MONGODB_MAX_POOL_SIZE, minPoolSize=0,
                                    maxIdleTimeMS=60_000)
    mongo.db = mongo.client[database or settings.MONGODB_DATABASE]
    await mongo.client.admin.command("ping")
    mongo.files = AsyncGridFSBucket(mongo.db, bucket_name="files")
    mongo.avatars = AsyncGridFSBucket(mongo.db, bucket_name="avatars")
    await ensure_schema(mongo.db)
    logger.info("Connected to MongoDB database '%s'", mongo.db.name)
    return mongo.db


async def close() -> None:
    if mongo.client is not None:
        await mongo.client.close()
    mongo.client = mongo.db = mongo.files = mongo.avatars = None


async def ensure_schema(db: AsyncDatabase) -> None:
    """Create collections, validators and indexes idempotently on startup."""
    existing = set(await db.list_collection_names())
    for name in COLLECTIONS:
        validator = VALIDATORS.get(name)
        if name not in existing:
            try:
                if validator:
                    await db.create_collection(name, validator=validator,
                                               validationLevel="moderate")
                else:
                    await db.create_collection(name)
            except CollectionInvalid:
                pass
        elif validator:
            await db.command({"collMod": name, "validator": validator,
                              "validationLevel": "moderate"})
        if name in INDEXES:
            await db[name].create_indexes(INDEXES[name])


def get_db() -> AsyncDatabase:
    if mongo.db is None:
        raise RuntimeError("Database not initialised")
    return mongo.db
