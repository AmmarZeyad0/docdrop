import io

import pytest
from PIL import Image
from pypdf import PdfWriter


def make_png(width: int = 800, height: int = 600, mode: str = "RGB") -> bytes:
    out = io.BytesIO()
    Image.new(mode, (width, height), color=0).save(out, format="PNG")
    return out.getvalue()


def make_jpeg(width: int = 640, height: int = 480) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (width, height), color=(200, 30, 30)).save(out, format="JPEG")
    return out.getvalue()


def make_pdf(pages: int = 3, password: str | None = None) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=595, height=842)
    if password:
        writer.encrypt(password)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@pytest.fixture
def png() -> bytes:
    return make_png()


@pytest.fixture
def pdf() -> bytes:
    return make_pdf()
