from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Config:
    database_url: str
    aws_region: str
    aws_endpoint_url: str | None
    s3_force_path_style: bool
    s3_bucket: str
    sqs_queue_url: str
    max_upload_bytes: int
    poll_wait_seconds: int
    max_messages: int
    visibility_timeout_seconds: int
    thumbnail_max_px: int
    metrics_port: int
    health_stale_seconds: int
    log_level: str


def _optional(env: Mapping[str, str], name: str) -> str | None:
    value = env.get(name, "").strip()
    return value or None


def _required(env: Mapping[str, str], name: str) -> str:
    value = _optional(env, name)
    if value is None:
        raise ConfigError(f"Missing required environment variable {name}")
    return value


def _int(env: Mapping[str, str], name: str, default: int, low: int, high: int) -> int:
    raw = _optional(env, name)
    if raw is None:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ConfigError(f'{name} must be a whole number, got "{raw}"') from None
    if not low <= value <= high:
        raise ConfigError(f"{name} must be between {low} and {high}, got {value}")
    return value


def _bool(env: Mapping[str, str], name: str, default: bool) -> bool:
    raw = _optional(env, name)
    if raw is None:
        return default
    if raw.lower() in ("true", "1", "yes"):
        return True
    if raw.lower() in ("false", "0", "no"):
        return False
    raise ConfigError(f'{name} must be true or false, got "{raw}"')


def load_config(env: Mapping[str, str] | None = None) -> Config:
    env = os.environ if env is None else env
    return Config(
        database_url=_required(env, "DATABASE_URL"),
        aws_region=_optional(env, "AWS_REGION") or "eu-west-2",
        aws_endpoint_url=_optional(env, "AWS_ENDPOINT_URL"),
        s3_force_path_style=_bool(env, "S3_FORCE_PATH_STYLE", False),
        s3_bucket=_required(env, "S3_BUCKET"),
        sqs_queue_url=_required(env, "SQS_QUEUE_URL"),
        max_upload_bytes=_int(env, "MAX_UPLOAD_MB", 10, 1, 100) * 1024 * 1024,
        poll_wait_seconds=_int(env, "POLL_WAIT_SECONDS", 20, 0, 20),
        max_messages=_int(env, "MAX_MESSAGES", 5, 1, 10),
        visibility_timeout_seconds=_int(env, "VISIBILITY_TIMEOUT_SECONDS", 60, 10, 43200),
        thumbnail_max_px=_int(env, "THUMBNAIL_MAX_PX", 256, 32, 2048),
        metrics_port=_int(env, "METRICS_PORT", 9100, 1, 65535),
        health_stale_seconds=_int(env, "HEALTH_STALE_SECONDS", 120, 30, 3600),
        log_level=(_optional(env, "LOG_LEVEL") or "INFO").upper(),
    )
