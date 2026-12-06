export interface Config {
  host: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  awsRegion: string;
  /** Endpoint for S3/SQS calls made by the API itself. Unset in AWS; set to an emulator locally. */
  awsEndpointUrl?: string;
  /** Endpoint written into presigned URLs. The browser calls this one, so it must be reachable from the browser. */
  s3PublicEndpoint?: string;
  s3ForcePathStyle: boolean;
  s3Bucket: string;
  sqsQueueUrl: string;
  maxUploadBytes: number;
  presignedUrlTtlSeconds: number;
  corsAllowedOrigins: string[];
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ConfigError(`Missing required environment variable ${name}`);
  }
  return value;
}

function optional(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = optional(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}, got "${raw}"`);
  }
  return value;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = optional(env, name);
  if (raw === undefined) return fallback;
  if (["true", "1", "yes"].includes(raw.toLowerCase())) return true;
  if (["false", "0", "no"].includes(raw.toLowerCase())) return false;
  throw new ConfigError(`${name} must be true or false, got "${raw}"`);
}

export function loadConfig(env: Env = process.env): Config {
  const maxUploadMb = integer(env, "MAX_UPLOAD_MB", 10, 1, 100);
  return {
    host: optional(env, "HOST") ?? "0.0.0.0",
    port: integer(env, "PORT", 8080, 1, 65535),
    logLevel: optional(env, "LOG_LEVEL") ?? "info",
    databaseUrl: required(env, "DATABASE_URL"),
    awsRegion: optional(env, "AWS_REGION") ?? "eu-west-2",
    awsEndpointUrl: optional(env, "AWS_ENDPOINT_URL"),
    s3PublicEndpoint: optional(env, "S3_PUBLIC_ENDPOINT"),
    s3ForcePathStyle: bool(env, "S3_FORCE_PATH_STYLE", false),
    s3Bucket: required(env, "S3_BUCKET"),
    sqsQueueUrl: required(env, "SQS_QUEUE_URL"),
    maxUploadBytes: maxUploadMb * 1024 * 1024,
    presignedUrlTtlSeconds: integer(env, "PRESIGNED_URL_TTL_SECONDS", 300, 30, 3600),
    corsAllowedOrigins: (optional(env, "CORS_ALLOWED_ORIGINS") ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}
