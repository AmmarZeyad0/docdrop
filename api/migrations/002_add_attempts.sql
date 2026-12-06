-- How many times the worker has picked this document up. SQS delivers at least once,
-- so a document can be processed more than once if a worker dies mid-job.
ALTER TABLE documents ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX documents_status_idx ON documents (status);
