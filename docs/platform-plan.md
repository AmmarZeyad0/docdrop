# DocDrop platform plan

The dev team handed over the app (see the main README). Everything that gets it into production is
yours: containers, pipeline, infrastructure, cluster, monitoring, and running it when it breaks.

## Rules

1. **Official docs only.** Docker, GitHub Actions, Terraform, Kubernetes, Helm, Argo CD and AWS docs.
   No copying other people's repos or following a tutorial step by step. New tool? Use the learning
   loop below.
2. **Stuck?** Try for 45 minutes and note what you tried. Then ask Claude. You get questions and hints
   first, the answer only if the hints don't get you there.
3. **Everything goes through a pull request** in your own repo, even working alone. One stage, one or
   more PRs, each with a description of what changed and why.
4. **Don't rewrite the app to make your life easier.** If the app gets in your way, open an issue
   (`DD-xx`) like a real platform team would. Real bugs get an issue and a small fix PR.
5. **Every stage ends with a defense.** A short decision record in `docs/decisions/`, then Claude asks
   you questions about it with no notes. Answers get scored, so you can see progress from Stage 0 on.
6. **Budget is $10 a month, hard.** Budget alert before the first `terraform apply`. EKS only in
   planned sessions, destroyed the same day.

## Learning a tool you've never used

Most stages bring at least one new tool. Learn each one the same way, on DocDrop, not on a demo app.

1. **Why (10 minutes).** Write two sentences in `docs/notes/<tool>.md`: what problem it solves in
   DocDrop, and what you would have to do by hand without it.
2. **Picture it (30 to 45 minutes).** Read the tool's official concepts or overview page. If it still
   doesn't click, watch **one** short video (under 20 minutes) that explains the ideas, from the tool's
   own channel or a conference talk. Never a follow-along build.
3. **Smallest working thing (1 to 2 hours).** Do the official getting-started on DocDrop, cut down
   to the smallest scope: one bucket, one service, one job.
4. **Grow it one piece at a time** with the reference docs open. One piece, one commit. If you can't
   explain a line, it doesn't go in.
5. **Break it on purpose.** Two or three breaks. Write down the symptom, the cause and the fix.
6. **Say it out loud.** Two minutes, no notes, recorded. Then ask Claude for `EXPLAIN:` questions
   or wait for the stage defense.

You are in the tutorial trap if: you've watched more than an hour before writing anything, you
pasted a block you can't explain, or you're opening a second video on the same thing.

## Stage 0: Baseline (now, alongside SAA-C03)

- [ ] Run the app exactly as the README says, natively. Upload a PNG, a JPEG, a real PDF and a fake one.
- [ ] Draw the architecture yourself without looking at the README diagram. Label every arrow with the
      call it makes (for example `sqs:SendMessage`). That drawing becomes your IAM design in Stage 3.
- [ ] Break it on purpose and write each one up the way you did for David: what you broke, what you
      saw, the commands that proved it, the cause, the fix.
  - [ ] Stop the worker and upload a file. What status does it show, and what does the queue show?
  - [ ] Point the api at a fresh empty database without running migrations. What does `/readyz` say?
        What happens when you upload?
  - [ ] Remove the bucket's CORS rule. Upload from the browser, then with curl. Why does one work?
  - [ ] Set `S3_PUBLIC_ENDPOINT` to a wrong address. What fails, and in which component?
  - [ ] Restart the moto container. What breaks, and why?
- [ ] Baseline interview with Claude: about 15 questions on this app, no notes. Scored.

## Stage 1: Containers (until the exam)

- [ ] Dockerfile for the api: multi-stage (build with dev dependencies, run with production ones
      only), non-root user, pinned base image, `migrations/` included.
- [ ] Dockerfile for the worker: non-root, pinned base image.
- [ ] Image for the frontend. Decide how the page reaches the api: same origin with `/api` proxied,
      or a separate origin with CORS. Write down why.
- [ ] `.dockerignore` for each image.
- [ ] Compose file with postgres, moto, a one-shot AWS setup, a one-shot migration, api, worker and
      frontend. The api must not start until the migration has **finished successfully**.
- [ ] Solve the presigned URL puzzle: inside compose the api reaches the emulator by its service name,
      but the browser needs `localhost`. Which variable fixes it, and why are there two?
- [ ] Healthchecks for every long-running service, using the endpoints in the README.
- [ ] Scan every image with Trivy. No critical findings. Record each image's size and explain it.
- [ ] Redo the Stage 0 break drills inside compose.

**Done when** a clean clone plus one command gives a working app on localhost, and `down -v` then
`up` works again.

## Stage 2: CI (GitHub Actions)

- [ ] On every PR: api lint, typecheck and tests; worker ruff and pytest.
- [ ] Build all images, scan them, fail the run on critical findings.
- [ ] Integration job: start the compose stack in CI and run the README's curl smoke test against it.
- [ ] On `main`: push images tagged with the git SHA. (ECR comes in Stage 3. Until then, GHCR.)

**Done when** a PR with a failing test or a critical vulnerability cannot produce an image.

## Stage 3: Terraform on AWS (always-on parts, close to $0)

- [ ] AWS Budgets alert at $5 and $10. First thing, before anything else.
- [ ] Remote state in S3 with locking.
- [ ] S3 bucket: private, encrypted, CORS for the frontend, lifecycle rules for DD-9 and DD-16.
- [ ] SQS queue plus a dead-letter queue.
- [ ] ECR repositories with a lifecycle policy so old images get deleted.
- [ ] GitHub OIDC provider and a role only your repo can assume. CI switches to ECR with no stored keys.
- [ ] IAM roles for the api and the worker, exactly as the README's IAM table, nothing more.
- [ ] Configuration in SSM Parameter Store (standard tier is free; Secrets Manager charges per secret).
- [ ] `terraform fmt`, `validate` and `plan` run on PRs.

**Done when** `terraform destroy` then `terraform apply` rebuilds it all, and the bill stays in cents.

## Stage 4: Kubernetes

Daily work on a local cluster (k3d or kind). EKS only in sessions.

- [ ] Helm chart for api, worker and frontend: probes from the README, resource requests and limits,
      migrations as a Job that runs before the api rolls out.
- [ ] Argo CD deploying the chart from Git.
- [ ] Config from Parameter Store into the cluster (External Secrets Operator).
- [ ] Autoscaling: the api on CPU, the worker on queue depth.
- [ ] EKS session: create the cluster with Terraform, give the api and worker AWS access through IAM
      roles for pods, deploy the same chart, run the smoke test, `terraform destroy` the same day.
      Never overnight. The control plane alone bills by the hour.

## Stage 5: Monitoring and incidents

- [ ] Prometheus and Grafana. Dashboard: uploads, processing time, outcomes, queue depth, DLQ depth.
- [ ] Alerts: DLQ not empty (DD-14), worker `/healthz` failing, api not ready, oldest message too old.
- [ ] Incident drills: Claude breaks things without telling you what. You find it, fix it and write a
      postmortem in `docs/postmortems/`.

## Stage 6: Defense

- [ ] A 2-minute and a 10-minute walkthrough of the project, recorded.
- [ ] Mock interview on everything above, scored against the Stage 0 baseline.
