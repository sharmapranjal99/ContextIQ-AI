"""DocumentLoaderService — extracts text (with page numbers) from supported formats."""
from __future__ import annotations

import csv
import io
import zipfile
from dataclasses import dataclass, field


class DocumentProcessingError(Exception):
    """A user-facing, meaningful reason why a document could not be processed."""


@dataclass
class Section:
    text: str
    page_number: int | None = None


@dataclass
class LoadedDocument:
    sections: list[Section]
    metadata: dict = field(default_factory=dict)

    @property
    def full_text(self) -> str:
        return "\n\n".join(s.text for s in self.sections if s.text)


class DocumentLoaderService:
    MIN_PDF_TEXT_CHARS = 20

    def sniff_valid(self, file_type: str, data: bytes) -> bool:
        """Magic-byte check so renamed binaries are rejected before processing."""
        if file_type == "pdf":
            return data[:1024].lstrip().startswith(b"%PDF")
        if file_type == "docx":
            if not data.startswith(b"PK"):
                return False
            try:
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    return "word/document.xml" in z.namelist()
            except zipfile.BadZipFile:
                return False
        # text formats: reject obvious binaries (NUL bytes in the first 8 KB)
        return b"\x00" not in data[:8192]

    def load(self, data: bytes, file_type: str) -> LoadedDocument:
        loader = {
            "pdf": self._load_pdf, "docx": self._load_docx, "txt": self._load_text,
            "markdown": self._load_text, "csv": self._load_csv,
        }.get(file_type)
        if loader is None:
            raise DocumentProcessingError(f"Unsupported file type: {file_type}")
        if not data:
            raise DocumentProcessingError("The file is empty.")
        return loader(data)

    # ---------------- formats ----------------
    def _load_pdf(self, data: bytes) -> LoadedDocument:
        import pymupdf

        try:
            doc = pymupdf.open(stream=data, filetype="pdf")
        except Exception as exc:
            raise DocumentProcessingError("The PDF is malformed or corrupted.") from exc
        if doc.needs_pass:
            raise DocumentProcessingError("The PDF is password-protected.")
        sections: list[Section] = []
        image_pages = 0
        with doc:
            page_count = doc.page_count
            for i, page in enumerate(doc, start=1):
                text = page.get_text("text") or ""
                if text.strip():
                    sections.append(Section(text=text, page_number=i))
                elif page.get_images(full=False):
                    image_pages += 1
            meta = {k: v for k, v in (doc.metadata or {}).items() if v and k in
                    ("title", "author", "subject", "creationDate")}
        total = sum(len(s.text.strip()) for s in sections)
        if total < self.MIN_PDF_TEXT_CHARS:
            if image_pages:
                raise DocumentProcessingError(
                    "OCR required: this PDF appears to contain only scanned images and no "
                    "extractable text. OCR is not supported in this free version.")
            raise DocumentProcessingError("No extractable text was found in this PDF.")
        return LoadedDocument(sections, {"page_count": page_count,
                                         "pages_without_text": page_count - len(sections),
                                         **meta})

    def _load_docx(self, data: bytes) -> LoadedDocument:
        import docx

        try:
            d = docx.Document(io.BytesIO(data))
        except Exception as exc:
            raise DocumentProcessingError("The DOCX file is malformed or corrupted.") from exc
        parts: list[str] = []
        for p in d.paragraphs:
            t = p.text.strip()
            if not t:
                continue
            style = (p.style.name or "").lower() if p.style is not None else ""
            if style.startswith("heading"):
                parts.append(f"\n{t}\n")
            else:
                parts.append(t)
        for table in d.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells]
                if any(cells):
                    parts.append(" | ".join(cells))
        text = "\n".join(parts)
        if not text.strip():
            raise DocumentProcessingError("No extractable text was found in this DOCX file.")
        # DOCX has no fixed pages; page numbers are not available.
        return LoadedDocument([Section(text=text)], {"paragraphs": len(d.paragraphs),
                                                     "tables": len(d.tables)})

    @staticmethod
    def _decode(data: bytes) -> str:
        for enc in ("utf-8-sig", "utf-16") if data[:2] in (b"\xff\xfe", b"\xfe\xff") else (
                "utf-8-sig",):
            try:
                return data.decode(enc)
            except UnicodeDecodeError:
                continue
        return data.decode("latin-1")

    def _load_text(self, data: bytes) -> LoadedDocument:
        text = self._decode(data)
        if not text.strip():
            raise DocumentProcessingError("The file contains no text.")
        return LoadedDocument([Section(text=text)], {"characters": len(text)})

    def _load_csv(self, data: bytes) -> LoadedDocument:
        text = self._decode(data)
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = list(csv.reader(io.StringIO(text), dialect))
        rows = [r for r in rows if any(c.strip() for c in r)]
        if len(rows) < 1:
            raise DocumentProcessingError("The CSV file contains no rows.")
        header = [h.strip() or f"column_{i + 1}" for i, h in enumerate(rows[0])]
        body = rows[1:] if len(rows) > 1 else rows
        # Each row becomes a self-describing line so chunks keep column context.
        lines = []
        for idx, row in enumerate(body, start=1):
            pairs = [f"{header[i] if i < len(header) else f'column_{i + 1}'}: {v.strip()}"
                     for i, v in enumerate(row) if v.strip()]
            lines.append(f"Row {idx}: " + "; ".join(pairs))
        return LoadedDocument([Section(text="\n".join(lines))],
                              {"rows": len(body), "columns": header[:50]})
