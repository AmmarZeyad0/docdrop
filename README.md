# DocDrop

Upload a receipt, an image or a PDF. DocDrop stores it in S3, a background worker works out what it is
(real file type, size, SHA-256, page count, image dimensions, a thumbnail) and the page shows the result.
this is just a test.
  
> **This is the application code as the dev team hands it over.** There are no Dockerfiles, no compose
> file, no CI pipeline, no Kubernetes manifests and no Terraform. Getting it to production is the
> platform work. The section [Notes for the platform team](#notes-for-the-platform-team) lists what the
> app expects from its environment.

## Architecture

```
                         ┌──────────────────────────────┐
                         │  Browser: frontend/           │
                         │  static HTML + JS, config.js  │
                         └───┬───────────┬───────────┬───┘
       1. POST /api/documents│           │2. PUT file│ 4. GET /api/documents (polls)
          3. POST .../complete           │ (presigned│
                             ▼           │  URL)     │
                     ┌───────────────┐   │           │
                     │ api           │◀──┼───────────┘
                     │ TypeScript    │   │
                     │ Fastify :8080 │   ▼
                     └──┬─────────┬──┘  ┌─────────────────────────┐
     INSERT / UPDATE    │         │     │ S3 bucket               │
          ┌─────────────┘         │     │  uploads/<id>/<name>    │
          ▼            SendMessage│     │  thumbnails/<id>.png    │
   ┌─────────────┐                ▼     └──────────▲──────────────┘
   │ Postgres    │         ┌────────────┐          │ GetObject uploads/...
   │ documents   │         │ SQS queue  │          │ PutObject thumbnails/...
   └──────▲──────┘         └─────┬──────┘          │
          │                      │ ReceiveMessage  │
          │  UPDATE results      ▼ DeleteMessage   │
          │               ┌────────────────────────┴─┐
          └───────────────│ worker                    │
                          │ Python, metrics on :9100  │
                          └───────────────────────────┘
```

| Component | Folder | Tech | Talks to |
|---|---|---|---|
| api | `api/` | Node.js, TypeScript, Fastify | Postgres, S3 (presign + HeadObject), SQS (send) |
| worker | `worker/` | Python, boto3, Pillow, pypdf | SQS (receive/delete), S3 (get/put), Postgres |
| frontend | `frontend/` | Plain HTML, CSS and JavaScript, no build step | api, S3 (through presigned URLs only) |
| Postgres | n/a | Postgres 16 | Schema owned by the api (`api/migrations/`) |
| S3 + SQS | n/a | AWS, or an emulator locally | |

### What happens when someone uploads a file

1. The page sends `POST /api/documents` with the file name, type and size.
2. The api checks the type (PNG, JPEG or PDF) and size, saves a row as `PENDING_UPLOAD` and returns a
   **presigned PUT URL** for `uploads/<id>/<name>`.
3. The browser uploads the file **straight to S3** with that URL. The file never passes through the api.
4. The page calls `POST /api/documents/<id>/complete`. The api checks the object really is in S3 and
   is not over the limit, sets the row to `QUEUED` and sends a job to SQS.
5. The worker long-polls SQS, sets the row to `PROCESSING`, downloads the file and looks at its first
   bytes to see what it really is (it ignores what the browser said).
6. Images get width, height and a PNG thumbnail (written to `thumbnails/<id>.png`). PDFs get a page
   count. Everything gets a size and SHA-256.
7. The worker saves the results (`PROCESSED`) or the reason it gave up (`FAILED`) and deletes the
   message.
8. The page polls `GET /api/documents` and shows the new status. Clicking a row fetches presigned
   download links for the original and the thumbnail.

Document status: `PENDING_UPLOAD` → `QUEUED` → `PROCESSING` → `PROCESSED` or `FAILED`.

SQS delivers **at least once**, so the worker can see the same job twice. It only works on rows that
are `QUEUED` or `PROCESSING` and skips the rest, so a duplicate does no harm.

## Repo layout

```
.
├── api/
│   ├── src/              # server.ts (entry point), app.ts (routes), migrate.ts (migration runner)
│   ├── migrations/       # 001_..., 002_... SQL, applied in order by migrate.ts
│   ├── test/             # vitest unit tests (no database or AWS needed)
│   └── .env.example
├── worker/
│   ├── docdrop_worker/   # main.py (loop), jobs.py (one message), analyse.py (file checks)
│   ├── tests/            # pytest unit tests (no database or AWS needed)
│   ├── requirements.txt  # runtime dependencies
│   └── requirements-dev.txt
├── frontend/             # index.html, app.js, styles.css, config.js
└── scripts/
    └── local-aws-setup.sh  # creates the bucket and queue on the local emulator
```

## Running it locally

This is how the dev team runs it day to day: Postgres and a fake AWS in Docker, the three apps
straight on the laptop.

**You need:** Node.js 22 or newer (we use 24 LTS), Python 3.12 or newer, Docker, and the AWS CLI v2.

For S3 and SQS we use [moto](https://github.com/getmoto/moto) in server mode. It is free and needs
no account. (We used LocalStack before, but since March 2026 it needs an account and an auth token.)
moto keeps everything in memory, so **if you restart it, run the setup script again**.

### 1. Start Postgres and the AWS emulator

```bash
docker run -d --name docdrop-postgres -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=docdrop postgres:16

docker run -d --name docdrop-moto -p 5000:5000 motoserver/moto:latest

./scripts/local-aws-setup.sh    # creates bucket docdrop-local (with CORS) and queue docdrop-jobs
```

### 2. Start the api

```bash
cd api
npm ci
cp .env.example .env
npm run migrate:dev     # creates the tables
npm run dev             # http://localhost:8080, restarts on code changes
```

Check it: `curl localhost:8080/readyz` should return `{"status":"ready"}`.

### 3. Start the worker

```bash
cd worker
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
set -a && source .env && set +a     # the worker reads plain environment variables
python -m docdrop_worker
```

Check it: `curl localhost:9100/healthz` should return `{"status": "ok", ...}`.

### 4. Serve the frontend

```bash
python3 -m http.server 5173 --directory frontend
```

Open http://localhost:5173, upload a PNG, JPEG or PDF, and watch it go from `QUEUED` to `PROCESSED`.

### Same thing with curl

Handy as a smoke test once the stack is running somewhere else (change `API`):

```bash
API=http://localhost:8080
printf '%%PDF-1.4\n%%EOF\n' > /tmp/test.pdf     # not a real PDF, so expect FAILED

CREATED=$(curl -s -X POST $API/api/documents -H 'content-type: application/json' \
  -d "{\"filename\":\"test.pdf\",\"contentType\":\"application/pdf\",\"sizeBytes\":$(wc -c < /tmp/test.pdf)}")
ID=$(echo "$CREATED" | python3 -c 'import sys,json; print(json.load(sys.stdin)["document"]["id"])')
URL=$(echo "$CREATED" | python3 -c 'import sys,json; print(json.load(sys.stdin)["upload"]["url"])')

curl -s -X PUT "$URL" -H 'Content-Type: application/pdf' --data-binary @/tmp/test.pdf
curl -s -X POST $API/api/documents/$ID/complete -H 'content-type: application/json' -d '{}'
sleep 3
curl -s $API/api/documents/$ID
```

## Configuration

Both apps read **environment variables only**. Nothing is hard-coded. In AWS, leave `AWS_ENDPOINT_URL`,
`S3_PUBLIC_ENDPOINT`, `S3_FORCE_PATH_STYLE` and the access keys unset.

### api

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | | Postgres connection string |
| `S3_BUCKET` | yes | | Bucket for uploads and thumbnails |
| `SQS_QUEUE_URL` | yes | | Full queue URL |
| `AWS_REGION` | no | `eu-west-2` | |
| `AWS_ENDPOINT_URL` | no | | Emulator address for calls the api makes. Local only |
| `S3_PUBLIC_ENDPOINT` | no | `AWS_ENDPOINT_URL` | Address written into presigned URLs. **The browser calls this one**, so it must be reachable from the browser, not just from the api. Local only |
| `S3_FORCE_PATH_STYLE` | no | `false` | `true` for emulators (`host/bucket/key` instead of `bucket.host/key`) |
| `PORT` | no | `8080` | |
| `HOST` | no | `0.0.0.0` | Address to listen on |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn`, `error` |
| `MAX_UPLOAD_MB` | no | `10` | Largest file accepted (1 to 100) |
| `PRESIGNED_URL_TTL_SECONDS` | no | `300` | How long upload and download links work |
| `CORS_ALLOWED_ORIGINS` | no | (none) | Comma-separated origins allowed to call the api from a browser. Leave empty if the page and the api share an origin |

### worker

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | | Postgres connection string (same database as the api) |
| `S3_BUCKET` | yes | | Same bucket as the api |
| `SQS_QUEUE_URL` | yes | | Same queue as the api |
| `AWS_REGION` | no | `eu-west-2` | |
| `AWS_ENDPOINT_URL` | no | | Emulator address. Local only |
| `S3_FORCE_PATH_STYLE` | no | `false` | `true` for emulators |
| `MAX_UPLOAD_MB` | no | `10` | Files bigger than this are failed without being read |
| `POLL_WAIT_SECONDS` | no | `20` | SQS long-poll wait (0 to 20) |
| `MAX_MESSAGES` | no | `5` | Messages fetched per poll (1 to 10) |
| `VISIBILITY_TIMEOUT_SECONDS` | no | `60` | How long a message stays hidden while being worked on. If the worker dies, SQS hands the message out again after this |
| `THUMBNAIL_MAX_PX` | no | `256` | Longest side of a thumbnail |
| `METRICS_PORT` | no | `9100` | Port for `/healthz` and `/metrics` |
| `HEALTH_STALE_SECONDS` | no | `120` | `/healthz` fails if the poll loop has not gone round for this long |
| `LOG_LEVEL` | no | `INFO` | |

### frontend

`frontend/config.js` sets `apiBaseUrl`. Empty string means "same origin as the page" (for example a
proxy that sends `/api/*` to the api). A full URL means the api lives somewhere else, and then that
origin has to be in the api's `CORS_ALLOWED_ORIGINS`. The file is loaded at runtime, so it can be
swapped per environment without rebuilding anything.

## API

| Method and path | What it does | Responses |
|---|---|---|
| `POST /api/documents` | Body `{filename, contentType, sizeBytes}`. Creates the row, returns the upload instructions | `201`, `400` bad input or type, `413` too big |
| `POST /api/documents/:id/complete` | Call after the upload. Checks the object, queues the job. Safe to call twice | `202` queued, `200` already past this step, `404`, `409` nothing uploaded yet, `413` real file too big, `503` queue down (try again) |
| `GET /api/documents?limit=50` | Newest first, 1 to 100 | `200` |
| `GET /api/documents/:id` | One document plus presigned `links.download` and `links.thumbnail` | `200`, `404` |
| `GET /healthz` | Liveness. Does not touch any dependency | `200` |
| `GET /readyz` | Readiness. Database reachable **and** all migrations applied | `200`, `503` with a reason |
| `GET /metrics` | Prometheus metrics | `200` |

## Health, metrics and logs

**Logs.** Both apps write one JSON object per line to stdout. Nothing goes to files.

**api metrics** (`:8080/metrics`): `docdrop_api_http_request_duration_seconds` (by method, route and
status code), `docdrop_api_documents_created_total`, `docdrop_api_documents_queued_total`, plus the
standard Node.js process metrics prefixed `docdrop_api_`.

**worker metrics** (`:9100/metrics`): `docdrop_worker_messages_total{outcome}` where outcome is
`processed`, `failed`, `skipped`, `invalid` or `retry`; `docdrop_worker_processing_seconds`;
`docdrop_worker_receive_errors_total`; `docdrop_worker_last_poll_timestamp_seconds`.

**worker `/healthz`** returns `200` while the poll loop keeps going round and `503` if it has been stuck
for `HEALTH_STALE_SECONDS`. It does **not** check AWS or Postgres: if SQS is down, restarting the worker
will not fix it, so that shows up in `docdrop_worker_receive_errors_total` instead.

## Tests and lint

Unit tests need no database and no AWS.

```bash
cd api && npm ci && npm run lint && npm run typecheck && npm test
cd worker && pip install -r requirements-dev.txt && ruff check . && ruff format --check . && pytest
```

## Notes for the platform team

**How each part runs**

| Part | Build | Run | Listens on |
|---|---|---|---|
| api | `npm ci && npm run build` (output in `dist/`) | `node dist/server.js` | 8080 |
| migrations | same build as the api | `node dist/migrate.js`, needs `migrations/` next to `dist/` | |
| worker | `pip install -r requirements.txt` | `python -m docdrop_worker` from `worker/` | 9100 |
| frontend | nothing to build | serve the four files as static files | |

Production only needs `dependencies` from `package.json`, not `devDependencies`.

**Migrations.** Run `node dist/migrate.js` before a new api version takes traffic. It is safe to run
repeatedly and safe if several copies start at once (a Postgres advisory lock makes them queue up).
Until migrations are applied, the api's `/readyz` returns `503 pending_migrations`. The worker never
migrates.

**Postgres.** Tested on 16. Both apps take a normal connection string. We have not tried RDS yet. RDS
expects TLS: add `?sslmode=verify-full&sslrootcert=/path/to/global-bundle.pem` to `DATABASE_URL` and
ship the AWS RDS CA bundle with the app.

**S3 bucket.** Private, with Block Public Access on. The browser only ever touches it through
presigned URLs. It needs a CORS rule allowing `PUT` and `GET` from the frontend's origin with any
headers (see `scripts/local-aws-setup.sh`), or uploads fail in the browser even though curl works.
Objects live under `uploads/` and `thumbnails/`.

**SQS queue.** A standard queue. The worker sets the visibility timeout on each receive
(`VISIBILITY_TIMEOUT_SECONDS`); keep it well above the slowest job. We recommend a dead-letter queue
with `maxReceiveCount` 5. Message body: `{"version": 1, "documentId": "<uuid>", "key": "<s3 key>"}`.
The worker only trusts `documentId` and reads the key from the database.

**IAM, per component**

| Component | Needs |
|---|---|
| api | `s3:PutObject` and `s3:GetObject` on the bucket's objects (signing upload and download links; `HeadObject` also counts as `s3:GetObject`). `s3:ListBucket` on the bucket, otherwise S3 answers `403` instead of `404` for a missing object and "complete before upload" returns `500` instead of `409`. `sqs:SendMessage` on the queue |
| worker | `s3:GetObject` on `uploads/*`, `s3:PutObject` on `thumbnails/*`, `sqs:ReceiveMessage` and `sqs:DeleteMessage` on the queue |

Both use the default AWS credential chain, so in AWS give each one its own IAM role. Never bake keys
into an image or commit them. A presigned URL only works while the credentials that signed it are
valid, so with short-lived role credentials a link can expire before `PRESIGNED_URL_TTL_SECONDS`.

**Probes and shutdown.** api: liveness `/healthz`, readiness `/readyz`. worker: liveness
`:9100/healthz`. Both handle `SIGTERM`. The api stops taking new connections and finishes requests in
flight. The worker finishes the message it is on and exits; with a 20 second poll that can take 20
seconds plus the job, so give it at least 30 seconds before a hard kill.

**Scaling.** The api keeps no state, so run as many copies as you like. Each worker handles one
message at a time; scale workers on queue depth (`ApproximateNumberOfMessagesVisible`).

**No login.** See DD-11 below. Do not put this on the open internet without something in front of it.

## Known issues

| Ticket | Problem |
|---|---|
| DD-9 | A presigned PUT does not limit size. The api catches it at `complete` and fails the document, but the oversized object stays in the bucket |
| DD-11 | No authentication. Anyone who can reach the api can upload and list every document |
| DD-14 | If a job ends up in the dead-letter queue, its document stays `PROCESSING` forever and nothing alerts on it |
| DD-16 | Rows stuck in `PENDING_UPLOAD` (user closed the tab) are never cleaned up, and neither are their objects |
| DD-17 | PDFs get no thumbnail |
