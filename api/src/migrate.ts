/**
 * Applies any SQL files in api/migrations that have not run yet, in order, one transaction each.
 *
 *   npm run migrate        (compiled, what you run in a deployment)
 *   npm run migrate:dev    (straight from TypeScript, for local work)
 *
 * Safe to run more than once, and safe if two copies start at the same time:
 * a Postgres advisory lock makes the second one wait for the first.
 * Only needs DATABASE_URL.
 */
import fs from "node:fs";
import { Client } from "pg";
import { listMigrationFiles, pendingMigrations } from "./migrations";

const LOCK_KEY = 4_242_001;

function log(level: string, msg: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra }));
}

async function migrate(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    log("fatal", "Missing required environment variable DATABASE_URL");
    process.exit(1);
  }

  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version    TEXT PRIMARY KEY,
         name       TEXT NOT NULL,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );

    const applied = await client.query<{ version: string }>("SELECT version FROM schema_migrations");
    const pending = pendingMigrations(
      listMigrationFiles(),
      applied.rows.map((row) => row.version),
    );

    if (pending.length === 0) {
      log("info", "database is up to date", { applied: applied.rowCount });
      return;
    }

    for (const file of pending) {
      const sql = fs.readFileSync(file.fullPath, "utf8");
      log("info", "applying migration", { migration: file.name });
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [file.version, file.name]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        log("error", "migration failed, rolled back", { migration: file.name, error: String(error) });
        throw error;
      }
    }
    log("info", "migrations applied", { count: pending.length });
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
}

migrate().catch((error) => {
  log("fatal", "migration run failed", { error: String(error) });
  process.exit(1);
});
