# DocDrop: what we are building and what it proves

`platform-plan.md` says what to do, stage by stage. This file says what you end up with, which
skills each part trains, and what you can honestly say about it on a CV and in an interview.

## How to score yourself

Score every skill in the score log (part 4) at Stage 0, then again at each stage's defense. Claude
scores too, from the defense questions, and when the two scores differ, the lower one goes in.

| Score | Means |
|---|---|
| 0 | Never touched it |
| 1 | Done it, but only with step-by-step help |
| 2 | Can do it with the docs open |
| 3 | Can do it **and explain why** without notes |
| 4 | Can debug it under pressure and teach it to someone else |

**Rule:** a skill goes on your CV only at 3 or above. Anything lower is something an interviewer can
take apart in two questions.

## Part 1: What we are building

**The app (handed over, done)**
- [x] TypeScript api, Python worker, static frontend, SQL migrations, unit tests

**Containers (Stage 1)**
- [ ] Three images: multi-stage where it helps, non-root, pinned base images, scanned with Trivy
- [ ] One compose file: Postgres, fake AWS, one-shot setup, one-shot migrations, api, worker, frontend
- [ ] A clean clone runs with one command

**CI (Stage 2)**
- [ ] Every PR: lint, typecheck, unit tests for both apps
- [ ] Every PR: images built and scanned, critical findings fail the run
- [ ] Every PR: the whole stack starts in CI and the curl smoke test passes
- [ ] `main`: images pushed, tagged with the git SHA

**AWS with Terraform (Stage 3), always on, close to $0**
- [ ] Budget alerts at $5 and $10
- [ ] Remote state in S3 with locking
- [ ] S3 bucket: private, encrypted, CORS, lifecycle rules
- [ ] SQS queue with a dead-letter queue
- [ ] ECR repositories with a lifecycle policy
- [ ] IAM: GitHub OIDC role (no stored keys), one role each for the api and the worker
- [ ] Config in SSM Parameter Store
- [ ] `terraform plan` on every PR

**Kubernetes (Stage 4)**
- [ ] Helm chart: api, worker, frontend, migrations as a Job before the api rolls out
- [ ] Argo CD deploys the chart from Git
- [ ] Config pulled from Parameter Store into the cluster
- [ ] api scales on CPU, worker scales on queue depth
- [ ] One EKS session: same chart, IAM roles for pods, smoke test, destroyed the same day

**Operations (Stage 5)**
- [ ] Prometheus and Grafana, one dashboard for the whole flow
- [ ] Alerts: dead-letter queue not empty, worker stuck, api not ready, oldest job too old
- [ ] At least three incident drills, each with a written postmortem

**Showing it (all stages)**
- [ ] A decision record per stage in `docs/decisions/`
- [ ] A platform diagram per stage in `docs/architecture.md`
- [ ] A 2-minute and a 10-minute walkthrough, recorded

## Part 2: Skills map

| # | Skill | What you will actually do | Stage | SAA-C03 domain | The interview question it prepares you for |
|---|---|---|---|---|---|
| 1 | HTTP and APIs | Call DocDrop with curl, read status codes, headers, CORS, presigned URLs | 0 | | "Why does it work with curl but fail in the browser?" |
| 2 | Linux processes | Signals, ports, environment variables, graceful shutdown | 0, 1 | | "What happens to your app when Kubernetes stops a pod?" |
| 3 | Docker images | Multi-stage builds, layer caching, non-root users, pinned bases, image size | 1 | | "How do you make an image smaller and safer?" |
| 4 | Compose and local environments | Healthchecks, start order, one-shot jobs, internal and public addresses | 1 | | "How do you make sure migrations finish before the app starts?" |
| 5 | Git and pull requests | Branches, small PRs with clear descriptions, reviews | All | | "Walk me through how a change gets to production." |
| 6 | CI | GitHub Actions jobs, caching, test gates, an end-to-end test in CI | 2 | | "How do you stop a broken build from shipping?" |
| 7 | Supply chain security | Image scanning, pinned versions, OIDC instead of access keys | 2, 3 | Secure | "How does your pipeline get into AWS without secrets?" |
| 8 | Terraform | Modules, remote state and locking, plan in CI, destroy and rebuild | 3 | | "What is in your state file and how do you protect it?" |
| 9 | AWS IAM | One least-privilege role per component, trust policies, roles for pods | 3, 4 | Secure | "Why did the api need s3:ListBucket?" |
| 10 | S3 and SQS | Bucket policy, CORS, lifecycle, visibility timeout, dead-letter queue | 3 | Resilient | "What is a dead-letter queue for, and who watches it?" |
| 11 | AWS networking and cost | VPC, subnets, security groups, NAT Gateway or VPC endpoints, budgets | 3, 4 | Cost, Performance | "How did you keep this under $10 a month?" |
| 12 | Databases in operations | Migrations as a release step, locks, connection pools, TLS to RDS | 1, 4 | Performance | "How do you run migrations safely with three replicas?" |
| 13 | Kubernetes core | Deployments, Services, probes, requests and limits, Jobs | 4 | | "Liveness or readiness: which one checks the database, and why?" |
| 14 | Helm | One chart, values per environment, hooks | 4 | | "Why Helm and not plain manifests?" |
| 15 | GitOps | Argo CD sync, drift, rollback through Git | 4 | | "What happens if someone edits production by hand?" |
| 16 | Secrets and config | Parameter Store, External Secrets, nothing in images | 3, 4 | Secure | "Where do your database credentials live?" |
| 17 | Autoscaling | api on CPU, worker on queue depth | 4 | Resilient | "Why not scale the worker on CPU?" |
| 18 | Observability | Metrics, dashboards, alerts on symptoms, not causes | 5 | | "What would you alert on for this app?" |
| 19 | Incident response | Find, fix, write it up without blame | 5 | | "Tell me about a time production broke." |
| 20 | Explaining your work | Defenses, decision records, walkthroughs | All | | "Walk me through your project in two minutes." |

## Part 3: Stage 0, API basics

You don't need an API course. You need about three hours of HTTP, learned on an app you already
have running. Watch a video only if, after the reading, you still can't explain a request and a
response out loud. If you do, one video under an hour, in one sitting, and no playlists.

**Read** (MDN, about 90 minutes): [Overview of HTTP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview),
then from the [MDN HTTP index](https://developer.mozilla.org/en-US/docs/Web/HTTP): HTTP messages,
request methods, response status codes, and the CORS guide.

**Do**, with DocDrop running locally. Use `curl -i` to see headers and `curl -v` to see the request too.
Write one or two lines per exercise in `docs/notes/http.md`.

- [ ] 1. `curl -i localhost:8080/healthz`. Name each part of the response: status line, headers, body.
- [ ] 2. `curl -v localhost:8080/api/documents`. Find the request line, the `Host` header and the
      response's `Content-Type`.
- [ ] 3. `POST /api/documents` with `sizeBytes` missing. What code comes back, and why is it a 400
      and not a 500?
- [ ] 4. Create a document properly. Why 201? What is inside `upload`, and who is meant to use it?
- [ ] 5. Call `complete` before uploading (409). Upload with the presigned URL, then call `complete`
      (202). Call it again (200). Why three different codes for the same call?
- [ ] 6. Ask to upload a GIF, then a file that claims to be 50 MB. Which codes, and why those?
- [ ] 7. Send `curl -i -X OPTIONS localhost:8080/api/documents -H 'Origin: http://localhost:5173' -H 'Access-Control-Request-Method: POST'`,
      then the same with another origin. What changed? Why doesn't CORS stop curl?
- [ ] 8. Read a presigned URL's query string: find `X-Amz-Expires`, `X-Amz-Credential` and
      `X-Amz-Signature`. Change one character of the signature and try the PUT. moto accepts it,
      and it accepts expired URLs too: it does not check signatures. Real S3 answers 403. Write that
      down and try it again on real S3 in Stage 3. (Lesson: an emulator is not the real thing.)
- [ ] 9. `curl localhost:8080/metrics` and find the `docdrop_api_http_request_duration_seconds_count`
      line with `status_code="409"`: that is the 409 you caused in step 5.
- [ ] 10. Out loud, no notes: what is the difference between a 4xx and a 5xx, and why should a client
      retry a 503 but never a 400?

## Part 4: Score log

Fill in a score from 0 to 4 at each defense.

| # | Skill | Stage 0 | Stage 1 | Stage 2 | Stage 3 | Stage 4 | Stage 5 | Final |
|---|---|---|---|---|---|---|---|---|
| 1 | HTTP and APIs | | | | | | | |
| 2 | Linux processes | | | | | | | |
| 3 | Docker images | | | | | | | |
| 4 | Compose and local environments | | | | | | | |
| 5 | Git and pull requests | | | | | | | |
| 6 | CI | | | | | | | |
| 7 | Supply chain security | | | | | | | |
| 8 | Terraform | | | | | | | |
| 9 | AWS IAM | | | | | | | |
| 10 | S3 and SQS | | | | | | | |
| 11 | AWS networking and cost | | | | | | | |
| 12 | Databases in operations | | | | | | | |
| 13 | Kubernetes core | | | | | | | |
| 14 | Helm | | | | | | | |
| 15 | GitOps | | | | | | | |
| 16 | Secrets and config | | | | | | | |
| 17 | Autoscaling | | | | | | | |
| 18 | Observability | | | | | | | |
| 19 | Incident response | | | | | | | |
| 20 | Explaining your work | | | | | | | |

## Part 5: What each stage lets you put on your CV

Only once that stage's defense scores 3 or more. Change the wording to match what you really built.

| After | CV line you will have earned |
|---|---|
| Stage 0 | Nothing yet. Running someone else's app is not a CV line |
| Stage 1 | Containerised a three-part document-processing app (TypeScript api, Python worker, static frontend) with non-root images scanned by Trivy, and a Compose stack with health-checked start-up and one-shot migrations |
| Stage 2 | Built a GitHub Actions pipeline that lints, tests and scans every change, runs an end-to-end smoke test against the whole stack, and blocks images with critical vulnerabilities |
| Stage 3 | Defined the AWS footprint in Terraform (S3, SQS with a dead-letter queue, ECR, least-privilege IAM, Parameter Store) with remote state and locking. CI reaches AWS through GitHub OIDC with no stored keys. Runs for under $10 a month |
| Stage 4 | Deployed with Helm and Argo CD, with migrations as a pre-deploy Job and the worker scaling on queue depth. Ran it on EKS with per-pod IAM roles |
| Stage 5 | Added Prometheus metrics, Grafana dashboards and alerts on queue age and dead-lettered jobs. Ran incident drills and wrote blameless postmortems |

## Part 6: Why this stack

The UK junior DevOps and cloud adverts we looked at in December 2026 kept asking for the same
things: EKS, Terraform with modules and remote state, Helm, IAM roles for pods, CI/CD pipelines,
Python or Bash scripting, GitOps, and CloudWatch alarms. Every one of those is in Parts 1 and 2.
