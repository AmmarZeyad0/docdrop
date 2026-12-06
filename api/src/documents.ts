import path from "node:path";

export const ALLOWED_CONTENT_TYPES = ["image/png", "image/jpeg", "application/pdf"] as const;
export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

export const DOCUMENT_STATUSES = ["PENDING_UPLOAD", "QUEUED", "PROCESSING", "PROCESSED", "FAILED"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** A row from the documents table, in snake_case as Postgres returns it. */
export interface DocumentRow {
  id: string;
  original_filename: string;
  content_type: string;
  declared_size_bytes: string;
  s3_key: string;
  status: DocumentStatus;
  detected_type: string | null;
  size_bytes: string | null;
  sha256: string | null;
  page_count: number | null;
  width: number | null;
  height: number | null;
  thumbnail_key: string | null;
  error: string | null;
  attempts: number;
  created_at: Date;
  updated_at: Date;
  processed_at: Date | null;
}

export interface NewDocument {
  id: string;
  originalFilename: string;
  contentType: AllowedContentType;
  declaredSizeBytes: number;
  s3Key: string;
}

export function isAllowedContentType(value: string): value is AllowedContentType {
  return (ALLOWED_CONTENT_TYPES as readonly string[]).includes(value);
}

/**
 * Turns whatever the browser sent into something safe to use in an S3 key:
 * no directories, no spaces or odd characters, never empty, never huge.
 * The original name is still stored in the database for display.
 */
export function sanitizeFilename(filename: string): string {
  const base = path.posix.basename(filename.replace(/\\/g, "/")).trim();
  const ext = path.posix.extname(base);
  const cleanExt = ext.slice(1).replace(/[^A-Za-z0-9]/g, "").slice(0, 10).toLowerCase();
  const stem = (ext ? base.slice(0, -ext.length) : base)
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  const suffix = cleanExt ? `.${cleanExt}` : "";
  const safeStem = (stem || "file").slice(0, 100 - suffix.length);
  return `${safeStem}${suffix}`;
}

export function objectKeyFor(id: string, filename: string): string {
  return `uploads/${id}/${sanitizeFilename(filename)}`;
}

/** The JSON shape the API returns. */
export interface DocumentDto {
  id: string;
  filename: string;
  contentType: string;
  status: DocumentStatus;
  declaredSizeBytes: number;
  sizeBytes: number | null;
  detectedType: string | null;
  sha256: string | null;
  pageCount: number | null;
  width: number | null;
  height: number | null;
  hasThumbnail: boolean;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
}

export function toDto(row: DocumentRow): DocumentDto {
  return {
    id: row.id,
    filename: row.original_filename,
    contentType: row.content_type,
    status: row.status,
    declaredSizeBytes: Number(row.declared_size_bytes),
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    detectedType: row.detected_type,
    sha256: row.sha256,
    pageCount: row.page_count,
    width: row.width,
    height: row.height,
    hasThumbnail: row.thumbnail_key !== null,
    error: row.error,
    attempts: row.attempts,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    processedAt: row.processed_at ? row.processed_at.toISOString() : null,
  };
}
