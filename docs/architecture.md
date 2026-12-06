# DocDrop architecture

How the application fits together, as the dev team built it. The diagrams are Mermaid, so GitHub
draws them straight from this file and they stay editable as plain text.

The platform around it (images, pipeline, AWS, Kubernetes, monitoring) is yours to design. Add a
diagram for it here at the end of each stage, so this file always shows what really runs.

## 1. Components

```mermaid
flowchart TB
  user([Person with a browser])
  page["frontend: static files<br/>index.html, app.js<br/>config.js sets the API address"]

  subgraph compute["Application (no state)"]
    direction LR
    migrate["migrate, one-shot<br/>node dist/migrate.js"]
    api["api<br/>TypeScript, Fastify<br/>port 8080"]
    worker["worker<br/>Python<br/>port 9100: healthz, metrics"]
  end

  subgraph state["State"]
    direction LR
    pg[("Postgres<br/>documents, schema_migrations")]
    s3[("S3 bucket<br/>uploads/ and thumbnails/")]
    sqs[["SQS queue<br/>one job per upload"]]
  end

  user --> page
  page -- "JSON over HTTP: /api/*" --> api
  page -- "PUT and GET with presigned URLs" --> s3
  migrate -- "CREATE, ALTER" --> pg
  api -- "INSERT, UPDATE, SELECT" --> pg
  api -- "HeadObject, signs URLs" --> s3
  api -- "SendMessage" --> sqs
  worker -- "ReceiveMessage, DeleteMessage" --> sqs
  worker -- "GetObject uploads/, PutObject thumbnails/" --> s3
  worker -- "UPDATE results" --> pg
```

| Part | Holds state? | Scales by | Talks to |
|---|---|---|---|
| frontend | No | Any static host or CDN | api, S3 (presigned URLs only) |
| api | No | More copies behind a load balancer | Postgres, S3, SQS |
| migrate | No | Runs once per release, before the api | Postgres |
| worker | No | More copies, on queue depth | SQS, S3, Postgres |
| Postgres | Yes | Bigger instance, read replicas later | |
| S3 | Yes | Managed by AWS | |
| SQS | Yes, until a job is deleted | Managed by AWS | |

## 2. One upload, start to finish

```mermaid
sequenceDiagram
  autonumber
  actor B as Browser
  participant A as api
  participant DB as Postgres
  participant S3 as S3
  participant Q as SQS
  participant W as worker

  B->>A: POST /api/documents (filename, contentType, sizeBytes)
  A->>DB: INSERT row, status PENDING_UPLOAD
  A-->>B: 201 with a presigned PUT URL
  B->>S3: PUT the file to that URL
  S3-->>B: 200
  B->>A: POST /api/documents/ID/complete
  A->>S3: HeadObject: is it there, how big is it?
  A->>DB: UPDATE status QUEUED
  A->>Q: SendMessage (documentId)
  A-->>B: 202 QUEUED
  W->>Q: ReceiveMessage (long poll, up to 20 s)
  Q-->>W: the job
  W->>DB: UPDATE status PROCESSING, only if QUEUED or PROCESSING
  W->>S3: GetObject uploads/ID/name
  opt the file is an image
    W->>S3: PutObject thumbnails/ID.png
  end
  W->>DB: UPDATE status PROCESSED, or FAILED with the reason
  W->>Q: DeleteMessage
  B->>A: GET /api/documents (every 3 s)
  A-->>B: status PROCESSED
```

Things to notice:

- **The file never goes through the api.** The browser sends it straight to S3. The api only signs a
  short-lived URL, so it stays small and fast however big the files get.
- **The api checks S3 before it queues anything** (step 7). A client that lies about uploading gets
  `409`, and a file over the limit gets `413`.
- **SQS can deliver a job twice.** The worker's `UPDATE ... WHERE status IN ('QUEUED', 'PROCESSING')`
  is what makes a duplicate harmless: a finished document is skipped.
- **The worker deletes the job last.** If it dies half way, the job comes back after the visibility
  timeout and another worker picks it up.

## 3. Document status

```mermaid
stateDiagram-v2
  [*] --> PENDING_UPLOAD: POST /api/documents
  PENDING_UPLOAD --> QUEUED: complete, file found in S3
  PENDING_UPLOAD --> FAILED: complete, file over the limit
  QUEUED --> PENDING_UPLOAD: SQS send failed
  QUEUED --> PROCESSING: worker claims the job
  PROCESSING --> PROCESSED: details saved
  PROCESSING --> FAILED: bad, missing or oversized file
  PROCESSED --> [*]
  FAILED --> [*]
  note right of PROCESSING
    A temporary error leaves it here.
    SQS hands the job out again
    and the worker picks it up.
  end note
```

A document can also get stuck: in `PENDING_UPLOAD` if the person never uploads (DD-16), or in
`PROCESSING` if its job ends up in the dead-letter queue (DD-14). Both are in the README's known
issues, and both are things your monitoring should catch.

## 4. Running it locally

How the dev team runs it before any containers exist (README, "Running it locally").

```mermaid
flowchart LR
  browser([Browser])

  subgraph laptop["Your laptop"]
    fe["frontend<br/>python3 -m http.server<br/>port 5173"]
    api["api<br/>npm run dev<br/>port 8080"]
    wk["worker<br/>python -m docdrop_worker<br/>port 9100"]
    subgraph docker["Docker: dependencies only"]
      pg[("postgres:16<br/>port 5432")]
      moto[["moto server<br/>fake S3 and SQS<br/>port 5000"]]
    end
  end

  browser --> fe
  browser -- "/api/*" --> api
  browser -- "presigned URLs: S3_PUBLIC_ENDPOINT" --> moto
  api --> pg
  api -- "AWS_ENDPOINT_URL" --> moto
  wk --> pg
  wk -- "AWS_ENDPOINT_URL" --> moto
```

Here `S3_PUBLIC_ENDPOINT` and `AWS_ENDPOINT_URL` are both `http://localhost:5000`. Once the api runs
in a container they stop being the same address. Working out why is part of Stage 1.

## 5. Trust boundaries

| Boundary | What protects it today | Gap |
|---|---|---|
| Browser to api | CORS limits which pages may call it from a browser. Inputs are validated. Error details are hidden | No login at all (DD-11) |
| Browser to S3 | Only presigned URLs: one object, one method, a few minutes | A presigned PUT does not cap the size (DD-9) |
| api and worker to AWS | The default credential chain, so an IAM role in AWS and no keys in code | Roles not written yet: that is Stage 3 |
| SQS message to worker | The worker trusts only `documentId` and reads the S3 key from Postgres | |
| Apps to Postgres | A connection string from the environment | TLS for RDS not set up yet |
