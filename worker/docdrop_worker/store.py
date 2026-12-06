"""Postgres access. The API owns the schema (api/migrations); the worker only updates rows."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

import psycopg
from psycopg.rows import dict_row

from docdrop_worker.analyse import Analysis


@dataclass
class ClaimedDocument:
    id: str
    s3_key: str
    attempts: int


class Store(Protocol):
    def claim(self, document_id: str) -> ClaimedDocument | None: ...
    def mark_processed(self, document_id: str, result: Analysis, thumbnail_key: str | None) -> None: ...
    def mark_failed(self, document_id: str, reason: str) -> None: ...


class PgStore:
    """Keeps one connection open and reconnects if it breaks."""

    def __init__(self, database_url: str) -> None:
        self._url = database_url
        self._conn: psycopg.Connection | None = None

    def _connection(self) -> psycopg.Connection:
        if self._conn is None or self._conn.closed or self._conn.broken:
            self._conn = psycopg.connect(self._url, autocommit=True, connect_timeout=10)
        return self._conn

    def _execute(self, sql: str, params: tuple[Any, ...]) -> dict[str, Any] | None:
        # If Postgres restarted while we were idle, our connection is dead but we only find out
        # on the next query. Reconnect and try once more before giving up.
        for attempt in (1, 2):
            try:
                with self._connection().cursor(row_factory=dict_row) as cur:
                    cur.execute(sql, params)
                    return cur.fetchone() if cur.description else None
            except psycopg.OperationalError:
                self.close()
                if attempt == 2:
                    raise
        return None  # unreachable, keeps type checkers happy

    def claim(self, document_id: str) -> ClaimedDocument | None:
        """QUEUED or PROCESSING -> PROCESSING. Anything else means someone already finished it."""
        row = self._execute(
            """
            UPDATE documents
               SET status = 'PROCESSING', attempts = attempts + 1, updated_at = now()
             WHERE id = %s AND status IN ('QUEUED', 'PROCESSING')
         RETURNING id, s3_key, attempts
            """,
            (document_id,),
        )
        if row is None:
            return None
        return ClaimedDocument(id=str(row["id"]), s3_key=row["s3_key"], attempts=row["attempts"])

    def mark_processed(self, document_id: str, result: Analysis, thumbnail_key: str | None) -> None:
        self._execute(
            """
            UPDATE documents
               SET status = 'PROCESSED', detected_type = %s, size_bytes = %s, sha256 = %s,
                   page_count = %s, width = %s, height = %s, thumbnail_key = %s,
                   error = NULL, processed_at = now(), updated_at = now()
             WHERE id = %s
            """,
            (
                result.detected_type,
                result.size_bytes,
                result.sha256,
                result.page_count,
                result.width,
                result.height,
                thumbnail_key,
                document_id,
            ),
        )

    def mark_failed(self, document_id: str, reason: str) -> None:
        self._execute(
            "UPDATE documents SET status = 'FAILED', error = %s, updated_at = now() WHERE id = %s",
            (reason[:500], document_id),
        )

    def close(self) -> None:
        if self._conn is not None:
            try:
                self._conn.close()
            finally:
                self._conn = None
