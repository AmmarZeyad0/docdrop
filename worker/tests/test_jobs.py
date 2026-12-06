import json
import uuid

import pytest
from conftest import make_pdf, make_png

from docdrop_worker.analyse import Analysis, BadFile
from docdrop_worker.jobs import Outcome, handle_message, parse_document_id
from docdrop_worker.store import ClaimedDocument

MAX = 10 * 1024 * 1024


class FakeStore:
    def __init__(self, status="QUEUED"):
        self.status = status
        self.result: Analysis | None = None
        self.thumbnail_key: str | None = None
        self.error: str | None = None
        self.claims = 0

    def claim(self, document_id):
        if self.status not in ("QUEUED", "PROCESSING"):
            return None
        self.status = "PROCESSING"
        self.claims += 1
        return ClaimedDocument(id=document_id, s3_key=f"uploads/{document_id}/file", attempts=self.claims)

    def mark_processed(self, document_id, result, thumbnail_key):
        self.status, self.result, self.thumbnail_key = "PROCESSED", result, thumbnail_key

    def mark_failed(self, document_id, reason):
        self.status, self.error = "FAILED", reason


class FakeStorage:
    def __init__(self, data: bytes | None = None, error: Exception | None = None):
        self.data = data
        self.error = error
        self.uploaded: dict[str, bytes] = {}

    def download(self, key, max_bytes):
        if self.error:
            raise self.error
        if self.data is None:
            raise BadFile("Uploaded file is missing from storage")
        return self.data

    def upload(self, key, data, content_type):
        self.uploaded[key] = data


def body(document_id: str) -> str:
    return json.dumps({"version": 1, "documentId": document_id, "key": "ignored"})


@pytest.fixture
def doc_id() -> str:
    return str(uuid.uuid4())


def test_parse_document_id():
    good = str(uuid.uuid4())
    assert parse_document_id(body(good)) == good
    assert parse_document_id("not json") is None
    assert parse_document_id('{"documentId": "nope"}') is None
    assert parse_document_id('{"other": 1}') is None


def test_image_is_processed_and_thumbnail_uploaded(doc_id):
    store, storage = FakeStore(), FakeStorage(make_png())
    assert handle_message(body(doc_id), store, storage, MAX, 128) is Outcome.PROCESSED
    assert store.status == "PROCESSED"
    assert store.thumbnail_key == f"thumbnails/{doc_id}.png"
    assert f"thumbnails/{doc_id}.png" in storage.uploaded


def test_pdf_is_processed_without_thumbnail(doc_id):
    store, storage = FakeStore(), FakeStorage(make_pdf(pages=2))
    assert handle_message(body(doc_id), store, storage, MAX, 128) is Outcome.PROCESSED
    assert store.result.page_count == 2
    assert store.thumbnail_key is None
    assert storage.uploaded == {}


def test_bad_file_marks_document_failed_and_deletes_message(doc_id):
    store, storage = FakeStore(), FakeStorage(b"definitely not a pdf")
    outcome = handle_message(body(doc_id), store, storage, MAX, 128)
    assert outcome is Outcome.FAILED and outcome.delete_message
    assert store.status == "FAILED"


def test_missing_object_marks_document_failed(doc_id):
    store = FakeStore()
    assert handle_message(body(doc_id), store, FakeStorage(None), MAX, 128) is Outcome.FAILED
    assert "missing" in store.error


def test_duplicate_delivery_is_skipped(doc_id):
    store = FakeStore(status="PROCESSED")
    assert handle_message(body(doc_id), store, FakeStorage(make_png()), MAX, 128) is Outcome.SKIPPED


def test_garbage_message_is_invalid():
    outcome = handle_message("hello", FakeStore(), FakeStorage(make_png()), MAX, 128)
    assert outcome is Outcome.INVALID and outcome.delete_message


def test_temporary_errors_bubble_up_so_the_message_is_retried(doc_id):
    store = FakeStore()
    with pytest.raises(ConnectionError):
        handle_message(body(doc_id), store, FakeStorage(error=ConnectionError("S3 timed out")), MAX, 128)
    # Still claimable on the next delivery
    assert store.status == "PROCESSING"
    assert not Outcome.RETRY.delete_message
