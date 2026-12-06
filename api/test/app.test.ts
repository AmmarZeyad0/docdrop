import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { FakeQueue, FakeStorage, FakeStore, testConfig } from "./fakes";

async function setup(configOverrides = {}) {
  const store = new FakeStore();
  const storage = new FakeStorage();
  const queue = new FakeQueue();
  const app = await buildApp({ config: testConfig(configOverrides), store, storage, queue, logger: false });
  return { app, store, storage, queue };
}

async function createDocument(app: Awaited<ReturnType<typeof setup>>["app"], body: object) {
  return app.inject({ method: "POST", url: "/api/documents", payload: body });
}

describe("health endpoints", () => {
  it("healthz is always ok", async () => {
    const { app, store } = await setup();
    store.down = true;
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
  });

  it("readyz is 503 when the database is down", async () => {
    const { app, store } = await setup();
    store.down = true;
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(503);
    expect(res.json().reason).toBe("database_unreachable");
  });

  it("readyz is 503 when migrations are pending", async () => {
    const { app, store } = await setup();
    store.pending = ["002"];
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ reason: "pending_migrations", pending: ["002"] });
  });

  it("readyz is 200 when everything is fine", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
  });

  it("serves prometheus metrics", async () => {
    const { app } = await setup();
    await app.inject({ method: "GET", url: "/healthz" });
    const res = await app.inject({ method: "GET", url: "/metrics" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("docdrop_api_http_request_duration_seconds");
  });
});

describe("POST /api/documents", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup();
  });

  it("creates a document and returns a presigned upload", async () => {
    const res = await createDocument(ctx.app, { filename: "receipt 01.png", contentType: "image/png", sizeBytes: 1200 });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.document.status).toBe("PENDING_UPLOAD");
    expect(body.document.filename).toBe("receipt 01.png");
    expect(body.upload.method).toBe("PUT");
    expect(body.upload.headers["Content-Type"]).toBe("image/png");
    expect(body.upload.url).toContain(`uploads/${body.document.id}/receipt_01.png`);
  });

  it("rejects unsupported content types", async () => {
    const res = await createDocument(ctx.app, { filename: "a.gif", contentType: "image/gif", sizeBytes: 10 });
    expect(res.statusCode).toBe(400);
  });

  it("rejects files over the limit", async () => {
    const res = await createDocument(ctx.app, { filename: "big.pdf", contentType: "application/pdf", sizeBytes: 5 * 1024 * 1024 });
    expect(res.statusCode).toBe(413);
  });

  it("rejects missing fields", async () => {
    const res = await createDocument(ctx.app, { filename: "a.png" });
    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/documents/:id/complete", () => {
  it("queues the document once the file is in storage", async () => {
    const { app, storage, queue } = await setup();
    const created = (await createDocument(app, { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 100 })).json();
    const id = created.document.id;
    storage.objects.set(`uploads/${id}/a.pdf`, 100);

    const res = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(res.statusCode).toBe(202);
    expect(res.json().document.status).toBe("QUEUED");
    expect(queue.sent).toEqual([{ documentId: id, key: `uploads/${id}/a.pdf` }]);
  });

  it("is safe to call twice", async () => {
    const { app, storage, queue } = await setup();
    const id = (await createDocument(app, { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 100 })).json().document.id;
    storage.objects.set(`uploads/${id}/a.pdf`, 100);

    await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    const second = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(second.statusCode).toBe(200);
    expect(queue.sent).toHaveLength(1);
  });

  it("returns 409 when nothing was uploaded", async () => {
    const { app } = await setup();
    const id = (await createDocument(app, { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 100 })).json().document.id;
    const res = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(res.statusCode).toBe(409);
  });

  it("fails the document when the real upload is over the limit", async () => {
    const { app, storage, queue } = await setup();
    const id = (await createDocument(app, { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 100 })).json().document.id;
    storage.objects.set(`uploads/${id}/a.pdf`, 10 * 1024 * 1024);

    const res = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(res.statusCode).toBe(413);
    expect(res.json().document.status).toBe("FAILED");
    expect(queue.sent).toHaveLength(0);
  });

  it("puts the document back to PENDING_UPLOAD when the queue is down", async () => {
    const { app, storage, queue, store } = await setup();
    const id = (await createDocument(app, { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 100 })).json().document.id;
    storage.objects.set(`uploads/${id}/a.pdf`, 100);
    queue.failNext = true;

    const res = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(res.statusCode).toBe(503);
    expect((await store.get(id))?.status).toBe("PENDING_UPLOAD");

    const retry = await app.inject({ method: "POST", url: `/api/documents/${id}/complete` });
    expect(retry.statusCode).toBe(202);
  });

  it("returns 404 for unknown or malformed ids", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "POST", url: "/api/documents/not-a-uuid/complete" })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: "POST", url: "/api/documents/00000000-0000-4000-8000-000000000000/complete" })).statusCode,
    ).toBe(404);
  });
});

describe("GET /api/documents/:id", () => {
  it("includes a thumbnail link once the worker has made one", async () => {
    const { app, store } = await setup();
    const id = (await createDocument(app, { filename: "a.png", contentType: "image/png", sizeBytes: 100 })).json().document.id;
    const row = await store.get(id);
    row!.status = "PROCESSED";
    row!.thumbnail_key = `thumbnails/${id}.png`;

    const res = await app.inject({ method: "GET", url: `/api/documents/${id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().document.hasThumbnail).toBe(true);
    expect(res.json().links.thumbnail).toContain(`thumbnails/${id}.png`);
  });
});

describe("errors", () => {
  it("hides internal error details from clients", async () => {
    const { app, store } = await setup();
    store.list = async () => {
      throw new Error('relation "documents" does not exist');
    };
    const res = await app.inject({ method: "GET", url: "/api/documents" });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe("internal_error");
    expect(res.body).not.toContain("relation");
  });

  it("keeps validation messages, which are useful to the caller", async () => {
    const { app } = await setup();
    const res = await createDocument(app, { filename: "a.png", contentType: "image/png" });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("sizeBytes");
  });
});

describe("CORS", () => {
  it("only answers configured origins", async () => {
    const { app } = await setup({ corsAllowedOrigins: ["http://localhost:5173"] });
    const allowed = await app.inject({
      method: "OPTIONS",
      url: "/api/documents",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");

    const other = await app.inject({
      method: "OPTIONS",
      url: "/api/documents",
      headers: { origin: "http://evil.example", "access-control-request-method": "POST" },
    });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
