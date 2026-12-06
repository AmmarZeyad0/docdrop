from __future__ import annotations

from typing import Any, Protocol

from botocore.exceptions import ClientError

from docdrop_worker.analyse import BadFile


class Storage(Protocol):
    def download(self, key: str, max_bytes: int) -> bytes: ...
    def upload(self, key: str, data: bytes, content_type: str) -> None: ...


class S3Storage:
    def __init__(self, client: Any, bucket: str) -> None:
        self._s3 = client
        self._bucket = bucket

    def download(self, key: str, max_bytes: int) -> bytes:
        try:
            response = self._s3.get_object(Bucket=self._bucket, Key=key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                raise BadFile("Uploaded file is missing from storage") from exc
            raise
        size = response.get("ContentLength", 0)
        if size > max_bytes:
            response["Body"].close()
            raise BadFile(f"File is {size} bytes, limit is {max_bytes}")
        return response["Body"].read()

    def upload(self, key: str, data: bytes, content_type: str) -> None:
        self._s3.put_object(Bucket=self._bucket, Key=key, Body=data, ContentType=content_type)
