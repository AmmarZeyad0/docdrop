import { Pool } from "pg";
import type { DocumentRow, NewDocument } from "./documents";
import { listMigrationFiles, pendingMigrations } from "./migrations";

/** Everything the HTTP layer needs from the database. Tests swap in a fake. */
export interface DocumentStore {
  create(doc: NewDocument): Promise<DocumentRow>;
  get(id: string): Promise<DocumentRow | null>;
  list(limit: number): Promise<DocumentRow[]>;
  /** PENDING_UPLOAD -> QUEUED. Returns null if the document was not in PENDING_UPLOAD. */
  markQueued(id: string): Promise<DocumentRow | null>;
  /** QUEUED -> PENDING_UPLOAD, used when the job could not be sent to the queue. */
  revertToPending(id: string): Promise<void>;
  markFailed(id: string, reason: string): Promise<DocumentRow | null>;
  ping(): Promise<void>;
  /** Versions of migration files that have not been applied yet. */
  pendingMigrationVersions(): Promise<string[]>;
  close(): Promise<void>;
}

export class PgDocumentStore implements DocumentStore {
  private readonly pool: Pool;

  /** Called when an idle pooled connection dies (for example Postgres restarted). Replace to use your logger. */
  onIdleError: (error: Error) => void = (error) =>
    console.error(JSON.stringify({ level: "warn", msg: "idle database connection lost", error: String(error) }));

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
    });
    // Without this listener, node-postgres re-throws the error and the whole process crashes
    // when the database drops an idle connection. The pool opens a fresh one on the next query.
    this.pool.on("error", (error) => this.onIdleError(error));
  }

  async create(doc: NewDocument): Promise<DocumentRow> {
    const result = await this.pool.query<DocumentRow>(
      `INSERT INTO documents (id, original_filename, content_type, declared_size_bytes, s3_key, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING_UPLOAD')
       RETURNING *`,
      [doc.id, doc.originalFilename, doc.contentType, doc.declaredSizeBytes, doc.s3Key],
    );
    return result.rows[0];
  }

  async get(id: string): Promise<DocumentRow | null> {
    const result = await this.pool.query<DocumentRow>("SELECT * FROM documents WHERE id = $1", [id]);
    return result.rows[0] ?? null;
  }

  async list(limit: number): Promise<DocumentRow[]> {
    const result = await this.pool.query<DocumentRow>(
      "SELECT * FROM documents ORDER BY created_at DESC LIMIT $1",
      [limit],
    );
    return result.rows;
  }

  async markQueued(id: string): Promise<DocumentRow | null> {
    const result = await this.pool.query<DocumentRow>(
      `UPDATE documents SET status = 'QUEUED', updated_at = now()
       WHERE id = $1 AND status = 'PENDING_UPLOAD'
       RETURNING *`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async revertToPending(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE documents SET status = 'PENDING_UPLOAD', updated_at = now()
       WHERE id = $1 AND status = 'QUEUED'`,
      [id],
    );
  }

  async markFailed(id: string, reason: string): Promise<DocumentRow | null> {
    const result = await this.pool.query<DocumentRow>(
      `UPDATE documents SET status = 'FAILED', error = $2, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, reason],
    );
    return result.rows[0] ?? null;
  }

  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }

  async pendingMigrationVersions(): Promise<string[]> {
    const files = listMigrationFiles();
    const exists = await this.pool.query<{ exists: boolean }>(
      "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists",
    );
    if (!exists.rows[0].exists) {
      return files.map((file) => file.version);
    }
    const applied = await this.pool.query<{ version: string }>("SELECT version FROM schema_migrations");
    return pendingMigrations(
      files,
      applied.rows.map((row) => row.version),
    ).map((file) => file.version);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
