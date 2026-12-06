import io

import pytest
from conftest import make_jpeg, make_pdf, make_png
from PIL import Image

from docdrop_worker.analyse import JPEG, PDF, PNG, BadFile, analyse, detect_type


def test_detects_types_from_content_not_names():
    assert detect_type(make_png()) == PNG
    assert detect_type(make_jpeg()) == JPEG
    assert detect_type(make_pdf()) == PDF
    assert detect_type(b"GIF89a....") is None
    assert detect_type(b"") is None


def test_png_gets_size_hash_and_thumbnail():
    data = make_png(800, 600)
    result = analyse(data, thumbnail_max_px=200)
    assert result.detected_type == PNG
    assert (result.width, result.height) == (800, 600)
    assert result.size_bytes == len(data)
    assert len(result.sha256) == 64
    assert result.page_count is None

    thumb = Image.open(io.BytesIO(result.thumbnail_png))
    assert thumb.format == "PNG"
    assert max(thumb.size) == 200


def test_jpeg_and_palette_images_work():
    assert analyse(make_jpeg()).detected_type == JPEG
    assert analyse(make_png(mode="P")).thumbnail_png is not None


def test_pdf_gets_page_count_and_no_thumbnail():
    result = analyse(make_pdf(pages=4))
    assert result.detected_type == PDF
    assert result.page_count == 4
    assert result.thumbnail_png is None


def test_password_protected_pdf_is_a_bad_file():
    with pytest.raises(BadFile, match="password"):
        analyse(make_pdf(password="secret"))


@pytest.mark.parametrize(
    "data",
    [
        b"just some text",
        make_png()[:60],  # cut off half way
        b"%PDF-1.7 this is not really a pdf",
    ],
)
def test_broken_files_are_bad_files(data):
    with pytest.raises(BadFile):
        analyse(data)
