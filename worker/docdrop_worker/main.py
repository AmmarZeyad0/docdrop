"""Entry point: python -m docdrop_worker"""

from __future__ import annotations

import json
import logging
import signal
import sys
import threading
import time
from typing import Any

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError

from docdrop_worker.config import Config, ConfigError, load_config
from docdrop_worker.jobs import Outcome, handle_message
from docdrop_worker.observability import (
    MESSAGES,
    PROCESSING_SECONDS,
    RECEIVE_ERRORS,
    Heartbeat,
    setup_logging,
    start_http_server,
)
from docdrop_worker.storage import S3Storage, Storage
from docdrop_worker.store import PgStore, Store

log = logging.getLogger("docdrop.worker")


def make_clients(cfg: Config) -> tuple[Any, Any]:
    """Credentials come from the default AWS chain: env vars locally, an IAM role in AWS."""
    session = boto3.session.Session(region_name=cfg.aws_region)
    retries = {"mode": "standard", "max_attempts": 3}
    s3 = session.client(
        "s3",
        endpoint_url=cfg.aws_endpoint_url,
        config=BotoConfig(
            retries=retries, s3={"addressing_style": "path" if cfg.s3_force_path_style else "auto"}
        ),
    )
    # read_timeout must be longer than the long-poll wait or every empty poll looks like an error.
    sqs = session.client(
        "sqs",
        endpoint_url=cfg.aws_endpoint_url,
        config=BotoConfig(retries=retries, read_timeout=cfg.poll_wait_seconds + 10),
    )
    return s3, sqs


def process_message(
    message: dict[str, Any], cfg: Config, sqs: Any, store: Store, storage: Storage
) -> Outcome:
    started = time.monotonic()
    try:
        outcome = handle_message(message["Body"], store, storage, cfg.max_upload_bytes, cfg.thumbnail_max_px)
    except Exception:
        log.exception(
            "temporary failure, message will be retried after the visibility timeout",
            extra={"fields": {"message_id": message.get("MessageId")}},
        )
        outcome = Outcome.RETRY
    PROCESSING_SECONDS.observe(time.monotonic() - started)
    MESSAGES.labels(outcome.value).inc()

    if outcome.delete_message:
        try:
            sqs.delete_message(QueueUrl=cfg.sqs_queue_url, ReceiptHandle=message["ReceiptHandle"])
        except (BotoCoreError, ClientError):
            # Not fatal: SQS will hand the message out again and the next run will SKIP it.
            log.exception(
                "could not delete message", extra={"fields": {"message_id": message.get("MessageId")}}
            )
    return outcome


def run(
    cfg: Config, sqs: Any, store: Store, storage: Storage, stop: threading.Event, heartbeat: Heartbeat
) -> None:
    log.info("worker started", extra={"fields": {"queue": cfg.sqs_queue_url, "bucket": cfg.s3_bucket}})
    while not stop.is_set():
        heartbeat.beat()
        try:
            response = sqs.receive_message(
                QueueUrl=cfg.sqs_queue_url,
                MaxNumberOfMessages=cfg.max_messages,
                WaitTimeSeconds=cfg.poll_wait_seconds,
                VisibilityTimeout=cfg.visibility_timeout_seconds,
            )
        except (BotoCoreError, ClientError):
            RECEIVE_ERRORS.inc()
            log.exception("could not read from SQS, trying again in 5 seconds")
            stop.wait(5)
            continue

        for message in response.get("Messages", []):
            process_message(message, cfg, sqs, store, storage)
            if stop.is_set():
                # Messages we did not get to become visible again after the visibility timeout.
                break
    log.info("worker stopped")


def main() -> None:
    try:
        cfg = load_config()
    except ConfigError as exc:
        print(json.dumps({"level": "fatal", "msg": str(exc)}), flush=True)
        sys.exit(1)

    setup_logging(cfg.log_level)
    stop = threading.Event()

    def on_signal(signum: int, _frame: object) -> None:
        log.info(
            "stop signal received, finishing the current message",
            extra={"fields": {"signal": signal.Signals(signum).name}},
        )
        stop.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    heartbeat = Heartbeat()
    server = start_http_server(cfg.metrics_port, heartbeat, cfg.health_stale_seconds)
    s3, sqs = make_clients(cfg)
    store = PgStore(cfg.database_url)
    try:
        run(cfg, sqs, store, S3Storage(s3, cfg.s3_bucket), stop, heartbeat)
    finally:
        server.shutdown()
        store.close()
