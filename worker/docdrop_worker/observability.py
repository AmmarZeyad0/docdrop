"""JSON logs, Prometheus metrics and the /healthz + /metrics HTTP server."""

from __future__ import annotations

import json
import logging
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest

MESSAGES = Counter("docdrop_worker_messages_total", "Messages handled, by outcome", ["outcome"])
PROCESSING_SECONDS = Histogram(
    "docdrop_worker_processing_seconds",
    "Time spent on one message",
    buckets=(0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30),
)
RECEIVE_ERRORS = Counter("docdrop_worker_receive_errors_total", "Failed calls to SQS ReceiveMessage")
LAST_POLL = Gauge("docdrop_worker_last_poll_timestamp_seconds", "Unix time of the last trip round the loop")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname.lower(),
            "logger": record.name,
            "msg": record.getMessage(),
        }
        entry.update(getattr(record, "fields", {}))
        if record.exc_info:
            entry["error"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


def setup_logging(level: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    for noisy in ("botocore", "boto3", "urllib3", "s3transfer"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


class Heartbeat:
    """The loop calls beat() every time round. /healthz fails if that stops happening."""

    def __init__(self) -> None:
        self._last = time.monotonic()

    def beat(self) -> None:
        self._last = time.monotonic()
        LAST_POLL.set(time.time())

    def age_seconds(self) -> float:
        return time.monotonic() - self._last


def start_http_server(port: int, heartbeat: Heartbeat, stale_after_seconds: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (name required by BaseHTTPRequestHandler)
            if self.path == "/metrics":
                self._send(200, generate_latest(), CONTENT_TYPE_LATEST)
            elif self.path == "/healthz":
                age = heartbeat.age_seconds()
                healthy = age < stale_after_seconds
                body = json.dumps(
                    {"status": "ok" if healthy else "stale", "last_loop_seconds_ago": round(age, 1)}
                )
                self._send(200 if healthy else 503, body.encode(), "application/json")
            else:
                self._send(404, b'{"error":"not_found"}', "application/json")

        def _send(self, status: int, body: bytes, content_type: str) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args: object) -> None:
            pass  # probes every few seconds would flood the logs

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    threading.Thread(target=server.serve_forever, name="http", daemon=True).start()
    return server
