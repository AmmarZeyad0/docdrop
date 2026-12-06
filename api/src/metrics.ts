import { collectDefaultMetrics, Counter, Histogram, Registry } from "prom-client";

export interface Metrics {
  registry: Registry;
  httpDuration: Histogram<"method" | "route" | "status_code">;
  documentsCreated: Counter;
  documentsQueued: Counter;
}

export function createMetrics(): Metrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: "docdrop_api_" });

  return {
    registry,
    httpDuration: new Histogram({
      name: "docdrop_api_http_request_duration_seconds",
      help: "HTTP request duration in seconds",
      labelNames: ["method", "route", "status_code"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [registry],
    }),
    documentsCreated: new Counter({
      name: "docdrop_api_documents_created_total",
      help: "Documents created (upload URL handed out)",
      registers: [registry],
    }),
    documentsQueued: new Counter({
      name: "docdrop_api_documents_queued_total",
      help: "Documents sent to the processing queue",
      registers: [registry],
    }),
  };
}
