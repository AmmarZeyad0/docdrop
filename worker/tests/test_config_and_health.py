import json
import socket
import urllib.error
import urllib.request

import pytest

from docdrop_worker.config import ConfigError, load_config
from docdrop_worker.observability import Heartbeat, start_http_server

BASE = {"DATABASE_URL": "postgresql://x", "S3_BUCKET": "b", "SQS_QUEUE_URL": "http://q"}


def test_defaults():
    cfg = load_config(BASE)
    assert cfg.aws_region == "eu-west-2"
    assert cfg.poll_wait_seconds == 20
    assert cfg.metrics_port == 9100
    assert cfg.max_upload_bytes == 10 * 1024 * 1024
    assert cfg.aws_endpoint_url is None


def test_missing_variable_is_named():
    with pytest.raises(ConfigError, match="SQS_QUEUE_URL"):
        load_config({"DATABASE_URL": "x", "S3_BUCKET": "b"})


def test_out_of_range_is_rejected():
    with pytest.raises(ConfigError, match="POLL_WAIT_SECONDS"):
        load_config({**BASE, "POLL_WAIT_SECONDS": "60"})


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode()


def test_health_and_metrics_endpoints():
    port = free_port()
    heartbeat = Heartbeat()
    server = start_http_server(port, heartbeat, stale_after_seconds=30)
    try:
        status, text = get(f"http://127.0.0.1:{port}/healthz")
        assert status == 200 and json.loads(text)["status"] == "ok"

        status, text = get(f"http://127.0.0.1:{port}/metrics")
        assert status == 200 and "docdrop_worker_messages_total" in text

        heartbeat._last -= 60  # pretend the loop has been stuck for a minute
        status, text = get(f"http://127.0.0.1:{port}/healthz")
        assert status == 503 and json.loads(text)["status"] == "stale"
    finally:
        server.shutdown()
