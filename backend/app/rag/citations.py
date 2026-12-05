"""CitationService — validates [S#] markers against the sources actually provided."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.rag.context_builder import BuiltContext

_GROUP = re.compile(r"\[((?:\s*S\d+\s*[,;]?)+)\]")
# Some models (e.g. gpt-oss) emit citations as 【S1】 or 【S1†L3-L5】; normalise to [S1].
_ALT = re.compile(r"[【\[]\s*(S\d+)\s*(?:†[^】\]]*)?[】\]]")
_LABEL = re.compile(r"S\d+")


@dataclass
class CitationReport:
    answer: str
    cited_labels: list[str] = field(default_factory=list)
    invalid_labels: list[str] = field(default_factory=list)
    total_markers: int = 0

    @property
    def validity(self) -> float | None:
        """Share of citation markers that point at a real provided source (None if none)."""
        if self.total_markers == 0:
            return None
        return (self.total_markers - len(self.invalid_labels)) / self.total_markers


class CitationService:
    def validate(self, answer: str, context: BuiltContext) -> CitationReport:
        valid = context.labels
        cited: list[str] = []
        invalid: list[str] = []
        total = 0

        def _replace(m: re.Match) -> str:
            nonlocal total
            labels = _LABEL.findall(m.group(1))
            keep = []
            for lab in labels:
                total += 1
                if lab in valid:
                    keep.append(lab)
                    if lab not in cited:
                        cited.append(lab)
                else:
                    invalid.append(lab)
            # Fabricated citation ids are removed from the displayed answer.
            return "".join(f"[{lab}]" for lab in keep)

        answer = _ALT.sub(lambda m: f"[{m.group(1)}]", answer)
        cleaned = _GROUP.sub(_replace, answer)
        return CitationReport(answer=cleaned, cited_labels=cited, invalid_labels=invalid,
                              total_markers=total)

    @staticmethod
    def sources_payload(context: BuiltContext, cited: list[str]) -> list[dict]:
        out = []
        for s in context.sources:
            d = s.to_dict()
            d["cited"] = s.label in cited
            d["excerpt"] = s.chunk.text[:600]
            out.append(d)
        return out
