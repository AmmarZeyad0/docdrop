"""What the worker does with one SQS message."""

from __future__ import annotations

import json
import logging
import uuid
from enum import StrEnum

from docdrop_worker.analyse import BadFile, analyse
from docdrop_worker.storage import Storage
from docdrop_worker.store import Store

log = logging.getLogger("docdrop.worker.jobs")


class Outcome(StrEnum):
    PROCESSED = "processed"  # done, results saved
    FAILED = "failed"  # the file is bad, document marked FAILED
    SKIPPED = "skipped"  # already finished earlier (SQS can deliver the same message twice)
    INVALID = "invalid"  # message body is not something we understand
    RETRY = "retry"  # something temporary broke; leave the message for SQS to redeliver

    @property
    def delete_message(self) -> bool:
        return self is not Outcome.RETRY


def parse_document_id(body: str) -> str | None:
    try:
        payload = json.loads(body)
        return str(uuid.UUID(str(payload["documentId"])))
    except (ValueError, KeyError, TypeError):
        return None


def handle_message(
    body: str, store: Store, storage: Storage, max_upload_bytes: int, thumbnail_max_px: int
) -> Outcome:
    """Exceptions other than BadFile are left to the caller, which treats them as RETRY."""
    document_id = parse_document_id(body)
    if document_id is None:
        log.error("message is not a valid DocDrop job", extra={"fields": {"body": body[:200]}})
        return Outcome.INVALID

    claimed = store.claim(document_id)
    if claimed is None:
        log.info("document already finished, skipping", extra={"fields": {"document_id": document_id}})
        return Outcome.SKIPPED

    # The S3 key comes from our database, not from the message, so a forged message
    # cannot make the worker read some other object.
    try:
        data = storage.download(claimed.s3_key, max_upload_bytes)
        result = analyse(data, thumbnail_max_px)
    except BadFile as exc:
        store.mark_failed(document_id, str(exc))
        log.warning("document failed", extra={"fields": {"document_id": document_id, "reason": str(exc)}})
        return Outcome.FAILED

    thumbnail_key = None
    if result.thumbnail_png is not None:
        thumbnail_key = f"thumbnails/{document_id}.png"
        storage.upload(thumbnail_key, result.thumbnail_png, "image/png")

    store.mark_processed(document_id, result, thumbnail_key)
    log.info(
        "document processed",
        extra={
            "fields": {
                "document_id": document_id,
                "type": result.detected_type,
                "bytes": result.size_bytes,
                "attempt": claimed.attempts,
            }
        },
    )
    return Outcome.PROCESSED
