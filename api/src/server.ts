import { buildApp } from "./app";
import { S3Storage, SqsJobQueue } from "./aws";
import { ConfigError, loadConfig } from "./config";
import { PgDocumentStore } from "./store";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(JSON.stringify({ level: "fatal", msg: error.message }));
      process.exit(1);
    }
    throw error;
  }

  const store = new PgDocumentStore(config.databaseUrl);
  const app = await buildApp({
    config,
    store,
    storage: new S3Storage(config),
    queue: new SqsJobQueue(config),
  });
  store.onIdleError = (error) =>
    app.log.warn({ err: error }, "idle database connection lost; the pool will reconnect on the next query");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "shutting down: no new connections, finishing in-flight requests");
    try {
      await app.close();
      await store.close();
      app.log.info("shutdown complete");
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, "error during shutdown");
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error) => {
  console.error(JSON.stringify({ level: "fatal", msg: "API failed to start", error: String(error) }));
  process.exit(1);
});
