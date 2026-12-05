"""ContextBuilder — packs ranked chunks into a labelled context within a token budget."""
from __future__ import annotations

from dataclasses import dataclass, field

from app.rag.retrievers import RetrievedChunk
from app.utils.common import estimate_tokens


@dataclass
class ContextSource:
    label: str  # "S1", "S2", ... — the only identifiers the LLM may cite
    chunk: RetrievedChunk
    tokens: int
    truncated: bool = False

    def to_dict(self) -> dict:
        return {"label": self.label, "tokens_estimate": self.tokens,
                "truncated": self.truncated, **self.chunk.to_dict()}


@dataclass
class BuiltContext:
    text: str
    sources: list[ContextSource] = field(default_factory=list)
    tokens_estimate: int = 0
    dropped_chunks: int = 0

    @property
    def labels(self) -> set[str]:
        return {s.label for s in self.sources}


def _neutralise(text: str) -> str:
    """Prevent retrieved text from closing our delimiters (prompt-injection hardening)."""
    return text.replace("<source", "‹source").replace("</source", "‹/source")


class ContextBuilder:
    def __init__(self, max_tokens: int = 3000, min_chunk_tokens: int = 60):
        self.max_tokens = max_tokens
        self.min_chunk_tokens = min_chunk_tokens

    def build(self, chunks: list[RetrievedChunk]) -> BuiltContext:
        blocks: list[str] = []
        sources: list[ContextSource] = []
        used = 0
        dropped = 0
        for chunk in chunks:
            label = f"S{len(sources) + 1}"
            page = f' page="{chunk.page_number}"' if chunk.page_number else ""
            header = f'<source id="{label}" document="{_neutralise(chunk.file_name)}"{page}>'
            body = _neutralise(chunk.text)
            overhead = estimate_tokens(header) + 4
            tokens = estimate_tokens(body) + overhead
            truncated = False
            remaining = self.max_tokens - used
            if tokens > remaining:
                if remaining - overhead < self.min_chunk_tokens:
                    dropped += 1
                    continue
                body = body[: (remaining - overhead) * 4].rsplit(" ", 1)[0] + " …"
                tokens = estimate_tokens(body) + overhead
                truncated = True
            blocks.append(f"{header}\n{body}\n</source>")
            sources.append(ContextSource(label=label, chunk=chunk, tokens=tokens,
                                         truncated=truncated))
            used += tokens
        return BuiltContext(text="\n\n".join(blocks), sources=sources, tokens_estimate=used,
                            dropped_chunks=dropped)
