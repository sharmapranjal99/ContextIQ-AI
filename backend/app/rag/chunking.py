"""ChunkingService — splits cleaned sections into overlapping chunks.

Uses LangChain's RecursiveCharacterTextSplitter, which tries to split on
paragraph -> line -> sentence -> word boundaries before falling back to characters,
so chunks stay semantically coherent. Chunks never cross page boundaries, so every
chunk keeps an accurate page number.
"""
from __future__ import annotations

from dataclasses import dataclass

from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.rag.loader import Section
from app.utils.common import estimate_tokens


@dataclass
class Chunk:
    index: int
    text: str
    page_number: int | None
    char_count: int
    token_estimate: int
    start_offset: int


class ChunkingService:
    SEPARATORS = ["\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ", ""]

    def __init__(self, chunk_size: int = 800, chunk_overlap: int = 150):
        if chunk_size < 100 or chunk_size > 4000:
            raise ValueError("chunk_size must be between 100 and 4000 characters")
        if chunk_overlap < 0 or chunk_overlap >= chunk_size:
            raise ValueError("chunk_overlap must be >= 0 and smaller than chunk_size")
        self.chunk_size = chunk_size
        self.chunk_overlap = chunk_overlap
        self._splitter = RecursiveCharacterTextSplitter(
            chunk_size=chunk_size, chunk_overlap=chunk_overlap, separators=self.SEPARATORS,
            keep_separator="end", add_start_index=True, strip_whitespace=True,
        )

    def split(self, sections: list[Section]) -> list[Chunk]:
        chunks: list[Chunk] = []
        for section in sections:
            if not section.text.strip():
                continue
            docs = self._splitter.create_documents([section.text])
            for d in docs:
                text = d.page_content.strip()
                if len(text) < 3:
                    continue
                chunks.append(Chunk(
                    index=len(chunks), text=text, page_number=section.page_number,
                    char_count=len(text), token_estimate=estimate_tokens(text),
                    start_offset=int(d.metadata.get("start_index", 0)),
                ))
        return chunks
