-- One row per uploaded file. The API creates it, the worker fills in the results.
CREATE TABLE documents (
    id                  UUID PRIMARY KEY,
    original_filename   TEXT        NOT NULL,
    content_type        TEXT        NOT NULL,
    declared_size_bytes BIGINT      NOT NULL,
    s3_key              TEXT        NOT NULL UNIQUE,
    status              TEXT        NOT NULL
        CHECK (status IN ('PENDING_UPLOAD', 'QUEUED', 'PROCESSING', 'PROCESSED', 'FAILED')),
    detected_type       TEXT,
    size_bytes          BIGINT,
    sha256              TEXT,
    page_count          INTEGER,
    width               INTEGER,
    height              INTEGER,
    thumbnail_key       TEXT,
    error               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at        TIMESTAMPTZ
);

CREATE INDEX documents_created_at_idx ON documents (created_at DESC);
