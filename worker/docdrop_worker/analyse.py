"""Works out what a file is and pulls details out of it. No AWS or database code in here."""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass

from PIL import Image, UnidentifiedImageError
from pypdf import PdfReader
from pypdf.errors import PdfReadError

PNG = "image/png"
JPEG = "image/jpeg"
PDF = "application/pdf"


class BadFile(Exception):
    """The file itself is the problem. Retrying will not help."""


@dataclass
class Analysis:
    detected_type: str
    size_bytes: int
    sha256: str
    page_count: int | None = None
    width: int | None = None
    height: int | None = None
    thumbnail_png: bytes | None = None


def detect_type(data: bytes) -> str | None:
    """Looks at the first bytes of the file. Ignores whatever the browser claimed."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG
    if data.startswith(b"\xff\xd8\xff"):
        return JPEG
    if data.startswith(b"%PDF-"):
        return PDF
    return None


def analyse(data: bytes, thumbnail_max_px: int = 256) -> Analysis:
    detected = detect_type(data)
    if detected is None:
        raise BadFile("Not a PNG, JPEG or PDF file")

    result = Analysis(detected_type=detected, size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest())

    if detected == PDF:
        result.page_count = _pdf_pages(data)
    else:
        result.width, result.height, result.thumbnail_png = _image_details(data, thumbnail_max_px)
    return result


def _pdf_pages(data: bytes) -> int:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise BadFile("PDF is password protected")
        return len(reader.pages)
    except BadFile:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError) as exc:
        raise BadFile(f"Could not read PDF: {exc}") from exc


def _image_details(data: bytes, max_px: int) -> tuple[int, int, bytes]:
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.load()
            width, height = img.size
            thumb = img.convert("RGBA") if img.mode not in ("RGB", "RGBA") else img.copy()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise BadFile(f"Could not read image: {exc}") from exc

    thumb.thumbnail((max_px, max_px))
    out = io.BytesIO()
    thumb.save(out, format="PNG", optimize=True)
    return width, height, out.getvalue()
