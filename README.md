# Email Job Scheduler — Engineering README

<a id="overview"></a>

## 1. Project Overview & Tech Stack

Full-stack delayed-email scheduler for the ReachInbox assignment. It accepts campaigns of up to **10,000 recipients**, persists every email in PostgreSQL, enqueues one BullMQ delayed job per email, enforces per-sender/per-campaign quotas and spacing with atomic Lua scripts, sends through **Ethereal SMTP**, and exposes a React dashboard for compose, mailbox, search, and monitoring. No cron is used: `jobId = email.id` makes queue state idempotent.

| Layer | Choice | Source |
| --- | --- | --- |
| API | Express 5, TypeScript, Zod, Helmet, cookie-parser, express-rate-limit | `backend/src/app.ts`, `backend/src/routes/*` |
| Persistence | Prisma 6.19.3 + PostgreSQL 16 | `backend/prisma/schema.prisma` |
| Queue/cache | BullMQ 6.7.8, ioredis 6, Redis 7 (AOF, noeviction) | `backend/src/queue/*`, `backend/src/lib/rateLimiter.ts` |
| Mail | Nodemailer 10 + Ethereal test accounts | `backend/src/mail/mailer.ts`, `backend/src/services/senders.ts` |
| Search | `@elastic/elasticsearch` 8.19.2 | `backend/src/lib/elasticsearch.ts`, `backend/src/services/emailSearch.ts` |
| Frontend | React 19, Vite 8, Tailwind 4, Tiptap 3, TanStack Query 5, Sonner | `frontend/src/*` |
| Ops | Bull Board 9.14, health endpoints, optional Caddy image | `backend/src/routes/admin.ts`, `frontend/Caddyfile` |
| Tests | Vitest 3 (Node backend, jsdom frontend) | `backend/tests/*`, `frontend/src/**/*.test.*` |

Backend requires Node **>=20.19**; frontend requires Node **>=22.12**. Recommend Node 22 LTS. Root `package.json` has no scripts.

<a id="toc"></a>

## 2. Table of Contents

- [1. Project Overview & Tech Stack](#overview)
- [2. Table of Contents](#toc)
- [3. Docker Setup & Quick Start](#docker)
- [4. Ethereal Email Setup & Environment Variables](#env)
- [5. Architecture Overview](#architecture)
- [6. Persistence, Idempotency & Crash Recovery](#persistence)
- [7. Rate Limiting, Concurrency & Throughput](#rate-limiting)
- [8. Handling Large Email Batches and Load Testing](#load-test)
- [9. Elasticsearch Search, Slack Integration & Bull Board Monitoring](#observability)
- [10. Features Implemented — Assignment Mapping](#features)
- [11. Engineering Trade-offs, Assumptions & Limitations](#tradeoffs)

<a id="docker"></a>

## 3. Docker Setup & Quick Start

### 3.1 Infrastructure

Compose defines infrastructure only; API and worker run via npm scripts.

```bash
docker compose config --quiet
docker compose up -d
docker compose ps
docker compose logs -f postgres redis elasticsearch
docker compose stop          # keep containers
docker compose start
docker compose down          # keep named volumes
docker compose down -v       # DESTRUCTIVE: delete pg-data, redis-data, es-data
```

| Service | Image | Host → container | Volume / healthcheck |
| --- | --- | --- | --- |
| `postgres` | `postgres:16-alpine` | `5433 → 5432` | `pg-data`; `pg_isready -U scheduler -d scheduler`; `infra/postgres/init.sql` creates `scheduler_test` on fresh volume |
| `redis` | `redis:7-alpine` | `6379 → 6379` | `redis-data`; `redis-cli ping`; AOF everysec, noeviction |
| `elasticsearch` | `docker.elastic.co/elasticsearch/elasticsearch:8.19.2` | `9200 → 9200` | `es-data`; single-node, security disabled locally, 512 MB heap, cluster-health check (10s/10s/30, 60s start period) |

### 3.2 First run

```bash
cd backend
cp .env.example .env          # DATABASE_URL is required; example points to Compose Postgres
npm install
npm run db:generate
npm run db:deploy
npm run dev                   # API: http://localhost:4000 (terminal 1)
```

```bash
cd backend
npm run dev:worker            # terminal 2; reconciles before consuming
```

```bash
cd frontend
cp .env.example .env
npm install
npm run dev                   # UI: http://localhost:5173 (terminal 3)
```

Open `http://localhost:5173` and sign in with Google. The Google callback calls `ensureUserSender()`; `GET /api/senders` also ensures a sender. `GET /auth/me` only returns the user. Bull Board is at `http://localhost:4000/admin/queues/`.

> Fresh DB: committed migrations predate `Campaign.attachments Json?`. Run `npm run db:migrate` once after `db:deploy` to generate the missing migration before using attachments (§11).

### 3.3 Verify

```bash
cd backend && npm run typecheck && npm test && npm run build
cd frontend && npm run typecheck && npm test && npm run build
curl http://localhost:4000/health/live
curl http://localhost:4000/health/ready
curl http://localhost:4000/api/emails/counts          # 401 until signed in
curl -u "$BULL_BOARD_USER:$BULL_BOARD_PASSWORD" http://localhost:4000/admin/queues/
```

Backend tests are configured by `backend/tests/testEnv.ts` via `backend/vitest.config.ts`: DB `scheduler_test` on `:5433`, Redis DB `/1`, ES index `emails_test`. Frontend tests use jsdom.

### 3.4 Optional production frontend image

There is no backend Dockerfile and no frontend service in Compose. `frontend/Dockerfile` builds with `node:22-bookworm-slim`, copies `dist/` into `caddy:2-alpine`, and uses `frontend/Caddyfile`: proxy `/api/*` and `/auth/*` to `{$BACKEND_ORIGIN:backend:4000}`, SPA fallback to `/index.html`.

```bash
docker build -t email-scheduler-frontend ./frontend
```

Set `TRUST_PROXY=true` on the API behind Caddy.

<a id="env"></a>

## 4. Ethereal Email Setup & Environment Variables

### 4.1 Ethereal accounts

- `ensureUserSender()` runs in the Google OAuth callback (`backend/src/routes/auth.ts`) and in `listSenders()` (`backend/src/services/senders.ts`). The visible `From` address is the user’s Google email; SMTP credentials come from a fresh Ethereal account.
- `npm run senders:create -- [count]` creates missing `@ethereal.email` senders (default `2`, max `50`) for the latest user; **requires one prior Google login**, is idempotent for existing addresses, sets `ETHEREAL_CACHE=no`, and prints credentials to stdout (`backend/scripts/createSenders.ts`).
- Sender CRUD: `GET /api/senders`, `GET /api/senders/:id`, `POST /api/senders`, `PATCH /api/senders/:id`, `DELETE /api/senders/:id` (`backend/src/routes/senders.ts`). There is no `POST /api/senders/test` route; preview URLs come from send results and are stored on sent emails.
- Passwords and Slack webhooks are AES-256-GCM encrypted as `v1.<iv>.<authTag>.<ciphertext>` using base64 `ENCRYPTION_KEY`, decrypted only when needed (`backend/src/lib/crypto.ts`). Never commit real credentials.

Generate secrets with `openssl rand -base64 32` or `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

### 4.2 Backend environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, `production`; production enables secure cookies and mandatory OAuth/Bull Board vars |
| `PORT` | `4000` | Express/Bull Board port |
| `DATABASE_URL` | required | Example from `.env.example`: `postgresql://scheduler:scheduler@localhost:5433/scheduler` |
| `REDIS_URL` | `redis://localhost:6379` | ioredis for queues/counters/readiness |
| `FRONTEND_URL` | `http://localhost:5173` | CORS origin and OAuth redirect target |
| `TRUST_PROXY` | `false` | `true`, `false`, or numeric hop count for `X-Forwarded-For` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | — | Google OAuth; `/auth/google` returns `503` if unset |
| `GOOGLE_REDIRECT_URI` | `http://localhost:4000/auth/google/callback` | Register in Google Console |
| `JWT_SECRET` | — | At least 32 chars; HMAC key for 7-day HttpOnly `session` cookie |
| `ENCRYPTION_KEY` | — | Base64 that decodes to exactly 32 bytes |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | — | Slack OAuth; required in production |
| `SLACK_REDIRECT_URI` | `http://localhost:4000/auth/slack/callback` | `/auth/slack/callback` and `/slack/callback` are registered |
| `ELASTICSEARCH_URL` | `http://localhost:9200` | ES node |
| `ELASTICSEARCH_INDEX` | `emails` | Derived index of `SENT` mail |
| `WORKER_CONCURRENCY` | `5` | Integer `1..100` |
| `MIN_DELAY_BETWEEN_SENDS_MS` | `2000` | Per-sender spacing gap |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | `200` | Sender hourly ceiling |
| `SEND_MAX_ATTEMPTS` | `3` | BullMQ attempts per job (`1..10`) |
| `BULL_BOARD_USER`, `BULL_BOARD_PASSWORD` | — | Basic Auth; must be set together; missing pair → `503` |

Production startup requires `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `BULL_BOARD_USER`, `BULL_BOARD_PASSWORD`. Treat `JWT_SECRET` and `ENCRYPTION_KEY` as mandatory everywhere.

Google: authorize `http://localhost:4000/auth/google/callback`, scopes `openid email profile`. Slack: `incoming-webhook` scope and redirect above; state is HMAC-signed for 10 minutes; use an HTTPS tunnel in real deployments. There are no email/password backend routes; the UI email form is an inert toast (`frontend/src/pages/LoginPage.tsx`).

Frontend: `VITE_API_PROXY` defaults to `http://localhost:4000` (Vite proxies `/api`, `/auth`); when set, `VITE_API_URL` prefixes every frontend API request, so leave it empty locally (`frontend/src/lib/api.ts`, `frontend/vite.config.ts`).

<a id="architecture"></a>

## 5. Architecture Overview

```mermaid
flowchart LR
  UI["React 19<br/>compose, mailboxes, search"] --> API["Express 5<br/>auth, REST, Zod"]
  API --> PG[("PostgreSQL 16<br/>users/senders/campaigns/emails/slack")]
  API --> SCHED["scheduleCampaign()"]
  SCHED --> PG
  SCHED --> Q[("BullMQ delayed jobs<br/>email-send")]
  API --> ES[("Elasticsearch<br/>SENT index")]
  API --> BB["Bull Board /admin/queues"]
  Q --> W["Worker + reconcile()"]
  W --> LUA[("Redis Lua<br/>quota + spacing")]
  W --> PG
  W --> SMTP["Ethereal SMTP"]
  W --> ES
  W --> SLACK["Slack webhook"]
  API --> H["/health/live + /health/ready"]
  H --> PG
  H --> Q
  H --> ES
```

**End-to-end flow:** (1) UI posts `senderId`, `subject`, `recipients`, `body`, `startAt`, `delaySeconds`, `hourlyLimit`, optional base64 `attachments`, and a generated `Idempotency-Key` to `POST /api/emails/schedule`; (2) API validates, dedupes, clamps `startAt`, inserts campaign + `SCHEDULED` emails in one transaction and enqueues 500-job chunks; (3) worker runs `reconcileScheduledEmails()` before consuming `send-email` jobs; (4) Lua reserves hourly quota then spacing slot; (5) quota exhaustion stores `quotaWindow`, updates `Email.scheduledAt = nextWindowStart + sequence`, moves the job to delayed and throws `DelayedError`, with a best-effort Slack alert deduped per user/sender/hour; spacing deferral stores `slot`, updates `scheduledAt`, and defers similarly; (6) processor claims `SCHEDULED → SENDING`, sends via Nodemailer with decrypted credentials and attachments; (7) success commits `SENT` with `messageId`/`previewUrl` (5 DB write retries), then ES indexing and Slack notification run via `Promise.allSettled`; (8) failures retry with exponential 5s backoff or end `FAILED`; (9) UI polls `/api/emails/scheduled` and `/api/emails/sent` every 5s; (10) Sent search calls `/api/search?q=...&size=100`.

**HTTP surface:** `GET /auth/google|/auth/google/callback`, `GET /auth/me`, `POST /auth/logout`, `GET /auth/slack|/auth/slack/callback|/slack/callback`, `POST /api/emails/schedule`, `GET /api/emails/counts|/scheduled|/sent|/:id`, `GET|POST /api/senders`, `GET|PATCH|DELETE /api/senders/:id`, `GET /api/search`, `GET /api/slack/connect|/api/slack/status|/api/slack`, `DELETE /api/slack`, `GET /admin/queues*`, `GET /health/live|/ready`. Errors are `{ error, code?, details? }`: `AppError` adds `code`, Zod adds `details[]`, 404/500 return a plain `error`, and search validation returns `400 { "error": "Invalid search query" }`. Rate limits: auth router 100 requests/15 min, Slack router 60/15 min.

<a id="persistence"></a>

## 6. Persistence, Idempotency & Crash Recovery

| Model | Key fields / constraints |
| --- | --- |
| `User` | `googleId @unique`, `email @unique`, relations to senders/campaigns/emails/Slack |
| `Sender` | encrypted `smtpPassEnc`, `@@unique([userId, email])`, cascade delete |
| `Campaign` | `subject`, `body`, `attachments Json?`, `startAt`, `delayMs`, `hourlyLimit`, `@@unique([userId, idempotencyKey])` |
| `Email` | `recipient`, `sequence`, `requestedAt`, `scheduledAt`, `status`, `sentAt`, `failedAt`, `attempts`, `error`, `messageId`, `previewUrl`; indexes `(campaignId, sequence)`, `(userId, status, scheduledAt)`, `(status, scheduledAt)`; unique `(campaignId, recipient)` |
| `SlackConnection` | `userId @unique`, encrypted `webhookUrlEnc`; plaintext `channelName`, `teamName`, `connectedAt`, `disabledAt` |

`EmailStatus = SCHEDULED | SENDING | SENT | FAILED`.

```mermaid
stateDiagram-v2
  [*] --> SCHEDULED: schedule + enqueue
  SCHEDULED --> SENDING: processor claims
  SENDING --> SENT: SMTP success
  SENDING --> SCHEDULED: retryable failure
  SENDING --> FAILED: final attempt / interrupted / orphan
  SCHEDULED --> SCHEDULED: quota or spacing deferral
  SENT --> [*]
  FAILED --> [*]
```

- PostgreSQL is source of truth; Redis holds disposable delayed jobs and counters; ES is derived.
- Header `Idempotency-Key` wins over the body key. Replays return the original campaign with `replayed: true` and recalculated `duplicatesRemoved`; concurrent duplicates with a key are resolved from Prisma `P2002`, while other `P2002` errors are rethrown.
- Recipient dedupe reports `duplicatesRemoved`; `jobId = email.id` makes re-enqueue safe.
- A `SENDING` row seen by the processor becomes `FAILED` with `Send was interrupted; not retried to avoid a duplicate`.
- `reconcileScheduledEmails()` pages `SCHEDULED` rows by `id` in batches of 500, re-enqueues missing/completed/failed jobs, restores `quotaWindow = hourWindowOf(scheduledAt)` only when `scheduledAt !== requestedAt`, and marks `SENDING` rows without a live job as `Send outcome unknown after restart`.
- This favors **at-most-once** delivery for interrupted sends; no duplicate auto-resend.

<a id="rate-limiting"></a>

## 7. Rate Limiting, Concurrency & Throughput

| Control | Default | Scope |
| --- | --- | --- |
| `WORKER_CONCURRENCY` | `5` (`1..100`) | parallel jobs per worker |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | `200` | `rl:sender:<id>:h:<window>` |
| Campaign `hourlyLimit` | `1..10000` | `rl:campaign:<id>:h:<window>`; effective rate = env ceiling + campaign limit |
| `MIN_DELAY_BETWEEN_SENDS_MS` | `2000` ms | `rl:sender:<id>:next` |
| Campaign `delaySeconds` | UI default `2`s, API `0..3600` | `rl:campaign:<id>:next` |
| `SEND_MAX_ATTEMPTS` | `3` | exponential backoff `5000`ms |

- Hourly Lua: `window = floor(now / 3600000)`; scans 744 buckets (~31 days), atomically INCRs sender + campaign counters, TTL `(window + 2) * HOUR - now`; returns future window or `-1`.
- Spacing Lua: `slot = max(now, storedSenderNext, storedCampaignNext)`, stores `slot + gap` with PX TTL; defer if `slot > now + 50ms`.
- `deferJob()` updates job data and `Email.scheduledAt`, then `moveToDelayed()` and throws `DelayedError`. The hourly Slack alert scopes `batch` when the campaign limit is tighter than the sender ceiling, otherwise `sender`; dedupe key is `slack:notified:<userId>:<senderId>:<hourWindow>` with TTL 3600s.
- Limits apply at **processing time**, not enqueue time: a 10k campaign is accepted immediately and paced. Defaults: max 200/hour per sender, ≥2s apart; concurrency cannot bypass Lua caps. `Sender.hourlyLimit` is stored but not enforced (§11).

<a id="load-test"></a>

## 8. Handling Large Email Batches and Load Testing

- `POST /api/emails/schedule` accepts ≤10,000 recipients, subject ≤300 chars, body ≤100,000 chars, ≤10 base64 attachments; dedupes, clamps `startAt`, sets `scheduledAt = firstSendAt + index * delayMs`.
- Transaction inserts campaign once, emails in 1,000-row chunks; enqueue uses 500-job chunks with deterministic IDs.
- CSV/TXT parser (`frontend/src/lib/parseLeads.ts`) accepts any column whose header contains `email`, ignores the header row, handles CRLF, rejects >10,000 rows or >1 MB, and reports empty/invalid rows.

```bash
cd backend
npm run senders:create -- 1     # only after one Google login
npm run load-test -- 1000 20 0
```

`loadTest.ts` validates `count` (default `1000`, integer `1..10000`), `hourlyLimit` (default `20`, positive integer), `delaySeconds` (default `0`, finite `>=0`; API later enforces `<=3600`). It picks the first sender by `createdAt asc`, generates `leadN@example.test`, uses `load-test-<timestamp>-<random>` as idempotency key, and prints elapsed time, campaign ID, limits, and `delayed|waiting|active|completed` job counts.

```bash
npm run clean         # prompt; exits without confirmation
npm run clean:yes     # non-interactive
npm run clean:full    # attempts legacy ratelimit:* cleanup; see §11
```

Cleanup refuses `NODE_ENV=production` (`Refusing to run clean in production.`), deletes emails → campaigns, obliterates `email-send`, clears ES docs with `deleteByQuery match_all`, preserves users/senders/Slack. Stop the worker first.

<a id="observability"></a>

## 9. Elasticsearch Search, Slack Integration & Bull Board Monitoring

**Elasticsearch:** client node `ELASTICSEARCH_URL`, `requestTimeout: 3000`, `maxRetries: 0`; `pingElasticsearch()` throws `Elasticsearch ping failed` when `ping()` resolves `false` (transport rejections propagate). Index is created lazily; only `SENT` docs are written after DB commit. Mapping: `id/userId/campaignId/senderId/senderEmail/messageId/previewUrl/status` keyword, `senderName/recipient/subject/body` text (`recipient.keyword`), `sentAt` date. `GET /api/search?q=&from=&size=` validates `q 1..200`, `from 0..10000`, `size 1..100` (defaults `0`/`20`). The bool query filters `userId` + `status:"SENT"`, then uses `multi_match` with `fields: ["subject^3","recipient^2","body","senderEmail"]`, `type:"best_fields"`, `fuzziness:"AUTO"`, sorted `sentAt desc`. The UI only searches Sent, debounces 300ms, requests `size=100`, and shows `Found N of M` (`N = hits.length`, `M = counts.sent`) or `Not found` (`SearchSummary.tsx`, `EmailSearchResults.tsx`).

**Slack:** routes `GET /api/slack/connect`, `GET /auth/slack`, `GET /auth/slack/callback`, `GET /slack/callback`, `GET /api/slack/status`, `GET /api/slack`, `DELETE /api/slack`; HMAC state valid 10 minutes; only `webhookUrlEnc` is encrypted, `channelName`/`teamName` are plaintext; no bot token. Quota alerts dedupe per user/sender/hour (TTL 3600s) and use a 5s fetch timeout; per-send notifications have no fetch timeout. HTTP `404`/`410` or bodies containing `invalid_auth`, `account_inactive`, `channel_not_found`, or `webhook_not_found` set `disabledAt`; the UI offers Connect (`SlackConnect.tsx`, `useSlack.ts`).

**Bull Board / health:** `/admin/queues` uses Basic Auth; missing credentials return `503 { "error": "Bull Board is not configured on the server" }`, wrong credentials `401`, valid `200`; queue `email-send`. `/health/live` → `{ "status": "ok" }`. `/health/ready` runs `SELECT 1`, Redis `PING`, ES `ping()` in parallel → `200 { "status":"ok", "checks": { "postgres":"up", "redis":"up", "elasticsearch":"up" } }` or `503 { "status":"unavailable", "checks": { ...:"down" } }`; errors are logged, not returned.

<a id="features"></a>

## 10. Features Implemented — Assignment Mapping

### 10.1 Backend

| Requirement | Implementation / source |
| --- | --- |
| Setup, validation, errors | `app.ts`, `config/env.ts`, `lib/errors.ts` |
| Prisma schema/migrations | 5 models, enums, unique/indexes, 2 migrations in `prisma/*` |
| Auth | Google OAuth, HMAC `session` cookie, `POST /auth/logout`, owner scoping — `routes/auth.ts`, `auth/token.ts` |
| Senders | Ethereal provisioning, AES-GCM encryption, GET/POST/PATCH/DELETE CRUD — `services/senders.ts`, `routes/senders.ts`, `lib/crypto.ts` |
| Email scheduler | Zod, dedupe, idempotency, 10k recipients, transaction — `services/schedule.ts`, `routes/campaigns.ts` |
| Background jobs | BullMQ delayed jobs, retries/backoff, graceful shutdown — `queue/emailQueue.ts`, `worker.ts` |
| Rate limits | Atomic Lua quota/spacing, deferral — `lib/rateLimiter.ts`, `queue/emailProcessor.ts` |
| Persistence/recovery | PostgreSQL truth, reconciliation, at-most-once — `queue/reconcile.ts` |
| Worker concurrency | `WORKER_CONCURRENCY` consumed by BullMQ `Worker` — `worker.ts` |
| Delivery | Nodemailer + Ethereal, decrypted SMTP, attachments forwarded, preview URL — `mail/mailer.ts` |
| Read APIs | Counts, `/scheduled`, `/sent`, detail with ownership — `routes/emailQueries.ts` |
| Slack/ES | OAuth webhook, quota alerts, per-send notifications, SENT index, search — `services/slack.ts`, `services/emailSearch.ts`, `routes/search.ts` |
| Ops/tests | Bull Board, health, router rate limits, Vitest — `routes/admin.ts`, `routes/health.ts`, `tests/*` |

### 10.2 Frontend

| Requirement | Implementation / source |
| --- | --- |
| Login/authentication | Functional Google link; email form is inert toast; `ProtectedRoute` guards all routes except `/login`; unknown → `/scheduled` (`LoginPage.tsx`, `App.tsx`, `ProtectedRoute.tsx`) |
| Dashboard and tables | `AppLayout`/`Sidebar` wrap `/scheduled` and `/sent`; Slack UI is rendered by `MailboxToolbar`; Sonner `Toaster` in `main.tsx` |
| Email compose | Recipient chips/paste, CSV/TXT, Tiptap rich text, subject, sender chosen by email match, generated `Idempotency-Key` (`ComposePage.tsx`, `RecipientField.tsx`, `RichTextEditor.tsx`, `parseLeads.ts`) |
| Scheduling controls | Now/later, delay seconds, hourly limit, validation; first/last send times shown in success toast (`SendLaterPopover.tsx`, `composeValidation.ts`) |
| Attachments | 10 files, 10MB each / 25MB total, allowed types, base64; rendered as preview/download cards in detail (`AttachmentSection.tsx`, `EmailDetailPage.tsx`) |
| Mailboxes | Status popover, 5s polling, 25/page “Load more”, skeletons/empty states (`MailboxPage.tsx`, `MailboxToolbar.tsx`, `EmailList.tsx`, `EmailRow.tsx`) |
| Elasticsearch search | Sent-only debounced search showing recipient/subject/date + `Found N of M` pill; `score`/`previewUrl` are typed but not rendered (`EmailSearchResults.tsx`, `SearchSummary.tsx`) |
| Email detail | DOMPurify-sanitized HTML via `dangerouslySetInnerHTML`, attachment cards/downloads, Ethereal preview link (`EmailDetailPage.tsx`) |
| Data layer | On 401 clear user and remove `emails`/`senders`; `refetchOnWindowFocus:false`; up to 2 retries for non-4xx; `/auth/me` no retries (`main.tsx`) |
| Tests | Vitest/Testing Library: `ProtectedRoute.test.tsx`, `EmailSearchResults.test.tsx`, `api.test.ts`, `composeValidation.test.ts`, `emailCounts.test.ts`, `parseLeads.test.ts` |

<a id="tradeoffs"></a>

## 11. Engineering Trade-offs, Assumptions & Limitations

**Trade-offs:** delayed jobs over cron (exact timing/observability); PostgreSQL truth + Redis derived state (durable audit, disposable queues); campaign stores body once (avoids 10k copies); Lua over app-level counters (atomic races); at-most-once for interrupted sends (no duplicates); ES/Slack hooks after commit because SMTP cannot join DB transactions; signed stateless Slack state; 5s polling over WebSockets; local ES security disabled for quick start.

**Assumptions:** Ethereal is a sandbox; Google login required; OAuth origins must match deployment; Redis/Postgres trusted internal services; ES required for full readiness; Compose exposes infrastructure only.

**Known limitations:**

1. `Campaign.attachments` is in `schema.prisma` but missing from committed migrations; run `npm run db:migrate` on a fresh DB and commit the generated migration later.
2. Frontend allows 10×10MB / 25MB total attachments, but `express.json({ limit: "1mb" })` caps the base64 body; body-parser raises `413`, but the custom error handler maps unknown errors to `500 {"error":"Something went wrong"}`.
3. `senders:create` prints Ethereal credentials to stdout unconditionally — local convenience only, unsuitable for production logs.
4. `Sender.hourlyLimit` is stored/exposed but the worker enforces only `MAX_EMAILS_PER_HOUR_PER_SENDER` and `Campaign.hourlyLimit`.
5. `clean:full` scans legacy `ratelimit:*`; live keys are `rl:*`, `rl:campaign:*` and `slack:notified:*`, so stale keys need `redis-cli SCAN/DEL` or `docker compose down -v`.
6. ES indexes only `SENT`; `/api/search` has no `status` parameter (Zod strips unknown keys), no `total`, caps `size<=100`; UI `M` comes from counts.
7. Scheduled mailbox search uses PostgreSQL `contains` (case-insensitive `LIKE`), not ES; the same path serves non-ES Sent list filtering.
8. Orphaned `SENDING` rows are failed, never auto-resent.
9. `Promise.allSettled()` results are ignored, so post-send ES/Slack hook failures are swallowed, not logged; no dead-letter queue. Only `notifyRateLimit()` logs its own failures.
10. `composeValidation.ts` does not check attachment sizes; `AttachmentSection.tsx` enforces them locally.
11. A decorative star button lives in `EmailDetailPage.tsx`; the underline toolbar button calls `toggleUnderline()` without registering a Tiptap Underline extension.
12. `backend/tests/slackRoutes.test.ts` expects older `{channelName,teamName}` / `204` and `connect(userId,{channelName})`; runtime returns `{connected,team,channel,connectedAt}` / `{ok:true}` and calls `connect(userId,teamName,channelName,webhookUrl)`.
13. Health and Bull Board routes are unversioned; enable `TRUST_PROXY` behind proxies for correct client IPs.
