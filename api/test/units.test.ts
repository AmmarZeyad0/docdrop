import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";
import { objectKeyFor, sanitizeFilename } from "../src/documents";
import { listMigrationFiles, MIGRATIONS_DIR, pendingMigrations } from "../src/migrations";

describe("sanitizeFilename", () => {
  it.each([
    ["receipt.png", "receipt.png"],
    ["my receipt (1).pdf", "my_receipt_1.pdf"],
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\me\\scan.jpg", "scan.jpg"],
    [".hidden", "hidden"],
    ["   ", "file"],
    ["فاتورة.pdf", "file.pdf"],
    ["Scan.JPG", "Scan.jpg"],
  ])("%s -> %s", (input, expected) => {
    expect(sanitizeFilename(input)).toBe(expected);
  });

  it("keeps the end of very long names so the extension survives", () => {
    const result = sanitizeFilename(`${"a".repeat(300)}.pdf`);
    expect(result).toHaveLength(100);
    expect(result.endsWith(".pdf")).toBe(true);
  });

  it("builds keys under uploads/<id>/", () => {
    expect(objectKeyFor("abc", "x y.png")).toBe("uploads/abc/x_y.png");
  });
});

describe("loadConfig", () => {
  const base = { DATABASE_URL: "postgres://x", S3_BUCKET: "b", SQS_QUEUE_URL: "http://q" };

  it("applies defaults", () => {
    const config = loadConfig(base);
    expect(config.port).toBe(8080);
    expect(config.host).toBe("0.0.0.0");
    expect(config.awsRegion).toBe("eu-west-2");
    expect(config.maxUploadBytes).toBe(10 * 1024 * 1024);
    expect(config.corsAllowedOrigins).toEqual([]);
  });

  it("parses lists and booleans", () => {
    const config = loadConfig({ ...base, CORS_ALLOWED_ORIGINS: "http://a, http://b", S3_FORCE_PATH_STYLE: "true" });
    expect(config.corsAllowedOrigins).toEqual(["http://a", "http://b"]);
    expect(config.s3ForcePathStyle).toBe(true);
  });

  it("names the missing variable", () => {
    expect(() => loadConfig({ S3_BUCKET: "b", SQS_QUEUE_URL: "q" })).toThrow(/DATABASE_URL/);
  });

  it("rejects bad numbers", () => {
    expect(() => loadConfig({ ...base, PORT: "eighty" })).toThrow(ConfigError);
  });
});

describe("migrations", () => {
  it("finds the shipped migrations in order", () => {
    const versions = listMigrationFiles(MIGRATIONS_DIR).map((file) => file.version);
    expect(versions).toEqual(["001", "002"]);
  });

  it("works out what is pending", () => {
    const files = listMigrationFiles(MIGRATIONS_DIR);
    expect(pendingMigrations(files, ["001"]).map((file) => file.version)).toEqual(["002"]);
  });

  it("refuses duplicate versions", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
    fs.writeFileSync(path.join(dir, "001_a.sql"), "");
    fs.writeFileSync(path.join(dir, "001_b.sql"), "");
    expect(() => listMigrationFiles(dir)).toThrow(/share version 001/);
  });
});
