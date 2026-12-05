"""TextCleaningService — normalizes extracted text before chunking."""
from __future__ import annotations

import re
import unicodedata

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_HYPHEN_BREAK = re.compile(r"(\w)-\n(\w)")
_MULTI_SPACE = re.compile(r"[ \t ]+")
_MULTI_NEWLINE = re.compile(r"\n{3,}")
_SINGLE_NEWLINE = re.compile(r"(?<![\n.:;!?])\n(?!\n|\s*[-*•\d#|]|Row \d)")


class TextCleaningService:
    def clean(self, text: str, *, join_wrapped_lines: bool = True) -> str:
        if not text:
            return ""
        text = unicodedata.normalize("NFKC", text)
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        text = _CONTROL.sub("", text)
        text = _HYPHEN_BREAK.sub(r"\1\2", text)          # de-hyphenate "infor-\nmation"
        if join_wrapped_lines:
            text = _SINGLE_NEWLINE.sub(" ", text)          # join hard-wrapped PDF lines
        text = _MULTI_SPACE.sub(" ", text)
        text = "\n".join(line.strip() for line in text.split("\n"))
        text = _MULTI_NEWLINE.sub("\n\n", text)
        return text.strip()
