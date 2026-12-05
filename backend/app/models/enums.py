from enum import StrEnum


class Role(StrEnum):
    USER = "user"
    ADMIN = "admin"


class DocumentStatus(StrEnum):
    UPLOADED = "uploaded"
    PROCESSING = "processing"
    CHUNKING = "chunking"
    EMBEDDING = "embedding"
    INDEXED = "indexed"
    FAILED = "failed"


ACTIVE_DOCUMENT_STATES = {DocumentStatus.UPLOADED, DocumentStatus.PROCESSING,
                          DocumentStatus.CHUNKING, DocumentStatus.EMBEDDING}


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class JobType(StrEnum):
    INDEX_DOCUMENT = "index_document"
    BUILD_EXPERIMENT = "build_experiment"


class NotificationType(StrEnum):
    INDEXING_SUCCESS = "indexing_success"
    INDEXING_FAILED = "indexing_failed"
    EVALUATION_COMPLETED = "evaluation_completed"
    EVALUATION_FAILED = "evaluation_failed"
    ACCOUNT = "account"


SUPPORTED_EXTENSIONS = {
    ".pdf": "pdf", ".txt": "txt", ".docx": "docx", ".md": "markdown",
    ".markdown": "markdown", ".csv": "csv",
}
