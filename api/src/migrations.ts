import fs from "node:fs";
import path from "node:path";

/** Migrations ship next to the compiled code: api/migrations/*.sql */
export const MIGRATIONS_DIR = path.resolve(__dirname, "..", "migrations");

const MIGRATION_FILE = /^(\d{3})_[a-z0-9_]+\.sql$/;

export interface MigrationFile {
  version: string;
  name: string;
  fullPath: string;
}

export function listMigrationFiles(dir: string = MIGRATIONS_DIR): MigrationFile[] {
  if (!fs.existsSync(dir)) {
    throw new Error(`Migrations folder not found: ${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((name) => MIGRATION_FILE.test(name))
    .sort()
    .map((name) => ({
      version: name.slice(0, 3),
      name,
      fullPath: path.join(dir, name),
    }));

  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.version)) {
      throw new Error(`Two migration files share version ${file.version}`);
    }
    seen.add(file.version);
  }
  return files;
}

export function pendingMigrations(files: MigrationFile[], applied: Iterable<string>): MigrationFile[] {
  const done = new Set(applied);
  return files.filter((file) => !done.has(file.version));
}
