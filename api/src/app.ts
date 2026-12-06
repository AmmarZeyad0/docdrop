import { randomUUID } from "node:crypto";
import cors from "@fastify/cors";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { JobQueue, ObjectStorage } from "./aws";
import type { Config } from "./config";
import { ALLOWED_CONTENT_TYPES, isAllowedContentType, objectKeyFor, toDto } from "./documents";
import { createMetrics, type Metrics } from "./metrics";
import type { DocumentStore } from "./store";

export interface AppDeps {
  config: Config;
  store: DocumentStore;
  storage: ObjectStorage;
  queue: JobQueue;
  metrics?: Metrics;
  logger?: FastifyServerOptions["logger"];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CreateBody {
  filename: string;
  contentType: string;
  sizeBytes: number;
}

interface IdParams {
  id: string;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, store, storage, queue } = deps;
  const metrics = deps.metrics ?? createMetrics();

  const app = Fastify({
    logger: deps.logger ?? { level: config.logLevel },
    bodyLimit: 16 * 1024,
  });

  if (config.corsAllowedOrigins.length > 0) {
    await app.register(cors, { origin: config.corsAllowedOrigins, methods: ["GET", "POST"] });
  }

  // Don't leak database or AWS error text to clients. Log it with the request id instead.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err: error }, "request failed");
      return reply.code(status).send({ error: "internal_error", requestId: request.id });
    }
    return reply.code(status).send({ error: error.code ?? "bad_request", message: error.message });
  });

  app.addHook("onResponse", async (request, reply) => {
    metrics.httpDuration
      .labels(request.method, request.routeOptions.url ?? "unmatched", String(reply.statusCode))
      .observe(reply.elapsedTime / 1000);
  });

  // ---- Health and metrics (not under /api) -------------------------------------------------

  // Liveness: the process is up and serving HTTP. Does not touch any dependency.
  app.get("/healthz", async () => ({ status: "ok" }));

  // Readiness: the database answers and every migration has been applied.
  app.get("/readyz", async (request, reply) => {
    try {
      await store.ping();
      const pending = await store.pendingMigrationVersions();
      if (pending.length > 0) {
        return reply.code(503).send({ status: "not_ready", reason: "pending_migrations", pending });
      }
      return { status: "ready" };
    } catch (error) {
      request.log.warn({ err: error }, "readiness check failed");
      return reply.code(503).send({ status: "not_ready", reason: "database_unreachable" });
    }
  });

  app.get("/metrics", async (_request, reply) => {
    reply.header("Content-Type", metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  // ---- Documents API -------------------------------------------------------------------------

  app.post<{ Body: CreateBody }>(
    "/api/documents",
    {
      schema: {
        body: {
          type: "object",
          required: ["filename", "contentType", "sizeBytes"],
          additionalProperties: false,
          properties: {
            filename: { type: "string", minLength: 1, maxLength: 255 },
            contentType: { type: "string", enum: [...ALLOWED_CONTENT_TYPES] },
            sizeBytes: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { filename, contentType, sizeBytes } = request.body;
      if (!isAllowedContentType(contentType)) {
        return reply.code(400).send({ error: "unsupported_content_type", allowed: ALLOWED_CONTENT_TYPES });
      }
      if (sizeBytes > config.maxUploadBytes) {
        return reply.code(413).send({ error: "file_too_large", maxBytes: config.maxUploadBytes });
      }

      const id = randomUUID();
      const key = objectKeyFor(id, filename);
      const row = await store.create({
        id,
        originalFilename: filename.trim(),
        contentType,
        declaredSizeBytes: sizeBytes,
        s3Key: key,
      });
      const uploadUrl = await storage.presignUpload(key, contentType, config.presignedUrlTtlSeconds);
      metrics.documentsCreated.inc();
      request.log.info({ documentId: id, key }, "document created");

      return reply.code(201).send({
        document: toDto(row),
        upload: {
          method: "PUT",
          url: uploadUrl,
          headers: { "Content-Type": contentType },
          expiresInSeconds: config.presignedUrlTtlSeconds,
        },
      });
    },
  );

  app.post<{ Params: IdParams }>("/api/documents/:id/complete", async (request, reply) => {
    const { id } = request.params;
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });

    const doc = await store.get(id);
    if (!doc) return reply.code(404).send({ error: "not_found" });

    // Calling complete twice is fine: just report where the document is now.
    if (doc.status !== "PENDING_UPLOAD") {
      return reply.send({ document: toDto(doc) });
    }

    const object = await storage.head(doc.s3_key);
    if (!object) {
      return reply.code(409).send({ error: "upload_not_found", message: "Upload the file before calling complete" });
    }
    // A presigned PUT does not limit the size, so check what actually landed in the bucket.
    if (object.sizeBytes > config.maxUploadBytes) {
      const failed = await store.markFailed(id, `File is ${object.sizeBytes} bytes, limit is ${config.maxUploadBytes}`);
      return reply.code(413).send({ error: "file_too_large", document: failed ? toDto(failed) : undefined });
    }

    const queued = await store.markQueued(id);
    if (!queued) {
      // Someone else completed it between our read and our update.
      const current = await store.get(id);
      return reply.send({ document: current ? toDto(current) : undefined });
    }

    try {
      await queue.send({ documentId: id, key: doc.s3_key });
    } catch (error) {
      request.log.error({ err: error, documentId: id }, "could not send job to queue");
      await store.revertToPending(id);
      return reply.code(503).send({ error: "queue_unavailable", message: "Try calling complete again" });
    }

    metrics.documentsQueued.inc();
    request.log.info({ documentId: id }, "document queued for processing");
    return reply.code(202).send({ document: toDto(queued) });
  });

  app.get<{ Querystring: { limit?: number } }>(
    "/api/documents",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { limit: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
        },
      },
    },
    async (request) => {
      const rows = await store.list(request.query.limit ?? 50);
      return { documents: rows.map(toDto) };
    },
  );

  app.get<{ Params: IdParams }>("/api/documents/:id", async (request, reply) => {
    const { id } = request.params;
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });

    const doc = await store.get(id);
    if (!doc) return reply.code(404).send({ error: "not_found" });

    const ttl = config.presignedUrlTtlSeconds;
    const links: { download?: string; thumbnail?: string } = {};
    if (doc.status === "PROCESSED" || doc.status === "QUEUED" || doc.status === "PROCESSING") {
      links.download = await storage.presignDownload(doc.s3_key, ttl);
    }
    if (doc.thumbnail_key) {
      links.thumbnail = await storage.presignDownload(doc.thumbnail_key, ttl);
    }
    return { document: toDto(doc), links };
  });

  return app;
}
