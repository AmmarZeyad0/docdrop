import type { JobQueue, ObjectStorage, ProcessJob } from "../src/aws";
import type { Config } from "../src/config";
import type { DocumentRow, NewDocument } from "../src/documents";
import type { DocumentStore } from "../src/store";

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    host: "127.0.0.1",
    port: 0,
    logLevel: "silent",
    databaseUrl: "postgres://unused",
    awsRegion: "eu-west-2",
    s3ForcePathStyle: true,
    s3Bucket: "test-bucket",
    sqsQueueUrl: "http://queue/test",
    maxUploadBytes: 1024 * 1024,
    presignedUrlTtlSeconds: 300,
    corsAllowedOrigins: [],
    ...overrides,
  };
}

export class FakeStore implements DocumentStore {
  rows = new Map<string, DocumentRow>();
  pending: string[] = [];
  down = false;

  async create(doc: NewDocument): Promise<DocumentRow> {
    const now = new Date();
    const row: DocumentRow = {
      id: doc.id,
      original_filename: doc.originalFilename,
      content_type: doc.contentType,
      declared_size_bytes: String(doc.declaredSizeBytes),
      s3_key: doc.s3Key,
      status: "PENDING_UPLOAD",
      detected_type: null,
      size_bytes: null,
      sha256: null,
      page_count: null,
      width: null,
      height: null,
      thumbnail_key: null,
      error: null,
      attempts: 0,
      created_at: now,
      updated_at: now,
      processed_at: null,
    };
    this.rows.set(row.id, row);
    return row;
  }

  async get(id: string) {
    return this.rows.get(id) ?? null;
  }

  async list(limit: number) {
    return [...this.rows.values()].slice(0, limit);
  }

  async markQueued(id: string) {
    const row = this.rows.get(id);
    if (!row || row.status !== "PENDING_UPLOAD") return null;
    row.status = "QUEUED";
    return row;
  }

  async revertToPending(id: string) {
    const row = this.rows.get(id);
    if (row && row.status === "QUEUED") row.status = "PENDING_UPLOAD";
  }

  async markFailed(id: string, reason: string) {
    const row = this.rows.get(id);
    if (!row) return null;
    row.status = "FAILED";
    row.error = reason;
    return row;
  }

  async ping() {
    if (this.down) throw new Error("connection refused");
  }

  async pendingMigrationVersions() {
    return this.pending;
  }

  async close() {}
}

export class FakeStorage implements ObjectStorage {
  objects = new Map<string, number>();

  async presignUpload(key: string) {
    return `http://s3.test/test-bucket/${key}?signed=upload`;
  }

  async presignDownload(key: string) {
    return `http://s3.test/test-bucket/${key}?signed=download`;
  }

  async head(key: string) {
    const size = this.objects.get(key);
    return size === undefined ? null : { sizeBytes: size };
  }
}

export class FakeQueue implements JobQueue {
  sent: ProcessJob[] = [];
  failNext = false;

  async send(job: ProcessJob) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("queue down");
    }
    this.sent.push(job);
  }
}
