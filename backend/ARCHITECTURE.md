# Architecture

## Reference audit

The reference backend is a two-process system: an Express API that persists campaigns
and enqueues one delayed BullMQ job per recipient, and a worker that sends through
Nodemailer/Ethereal. Postgres is the source of truth; Redis holds delayed jobs and the
rate-limit counters. Two atomic Lua scripts reserve an hourly quota and a minimum
spacing slot, and a startup reconciler re-adds any SCHEDULED row whose job is missing.
The scheduler is deliberately driven by BullMQ delayed jobs, not a cron process.

## Kept

- The delayed-job model: one job per email, `jobId = email.id`, so enqueueing is idempotent.
- The two-step Redis limiter (hourly quota + spacing), including its Lua atomicity.
- The SCHEDULED -> SENDING -> SENT/FAILED claim, including at-most-once handling of
  interrupted SENDING rows.
- Startup reconciliation and the worker's deferred-job flow (`DelayedError`).
- The small console logger, the mailer transport cache, and the general Express shape.

## Changed and why

| Area | Reference | New design | Reason |
|---|---|---|---|
| Email storage | subject + body copied onto every Email | Email stores only `campaignId`, `userId`, recipient and send state; subject/body live on Campaign | Avoids multiplying payload size by recipient count |
| Senders | global, `smtpPass` plaintext | owned by User, `smtpPassEnc` AES-256-GCM, unique `(userId, email)` | Tenant isolation and credential protection |
| Auth | Passport + plain JWT | `google-auth-library` + OAuth `state` cookie later; JWT min 32 chars | No Passport dependency, CSRF protection |
| Idempotency | none at request level | optional `Campaign.idempotencyKey`, unique `(userId, idempotencyKey)` | Safe client retries |
| Limits | campaign hourly limit only | campaign limit + per-sender hourly limit + env ceiling | A sender cannot be exhausted by many campaigns |
| Security | no helmet, no rate limit, short JWT | helmet, CORS credentials allow-list, Express rate limit, fail-fast env | Production baseline |
| Search | Postgres LIKE only | Elasticsearch index later; Postgres remains source of truth | Fast cross-campaign search |
| Operations | no queue UI | Bull Board, `/health/live`, `/health/ready` | Observable operations |
| Integrations | Google only | Google OAuth, Slack incoming webhook | Product requirements |
| Tests | none | Vitest with a dedicated test DB and Redis DB index | Regression safety |

## Final design

### Processes

- **API** (`src/index.ts`): validates input, owns Postgres writes, enqueues jobs, serves
  auth, sender, campaign, query, search, Slack, health and Bull Board routes.
- **Worker** (`src/worker.ts`): claims Email rows, enforces limits, sends mail, writes
  SENT/FAILED, then indexes the message in Elasticsearch and posts a Slack notification.
  Multiple workers may run against the same Redis/Postgres.
- No cron, no repeatable jobs. Timing comes only from BullMQ `delay` values.

### Data model

- `User` -> many `Sender`, `Campaign`, `Email`; one `SlackConnection`.
- `Sender` owns encrypted SMTP credentials and an optional hourly limit.
- `Campaign` stores the message body once, plus start/delay/hourly limit/idempotency key.
- `Email` stores recipient, sequence, requested/scheduled time and send outcome only.
  The sender is reached through `Campaign`, so it is not duplicated per row.
- Indexes: `Email(userId, status, scheduledAt)` and `Email(status, scheduledAt)`;
  uniqueness on `Email(campaignId, recipient)` and `Campaign(userId, idempotencyKey)`.

### Security

- Secrets only from env; Zod fails fast, and production requires Google, Slack and
  Bull Board credentials.
- SMTP passwords and Slack webhook URLs are encrypted with AES-256-GCM (random IV,
  auth tag) using a 32-byte base64 key.
- Cookies are httpOnly, SameSite=Lax, Secure in production; OAuth uses signed `state`.
- Helmet, strict CORS with credentials, JSON body limit and request rate limiting.
- Central error handler returns stable public messages and logs internals only.

### Operations

- `GET /health/live` is process-only; `GET /health/ready` checks Postgres, Redis and
  Elasticsearch and returns 503 when any dependency is down.
- Redis runs with AOF and `noeviction`; delayed jobs must survive restarts.
- Docker Compose provides Postgres 16, Redis 7 and single-node Elasticsearch 8 for local
  development only. Elasticsearch security must be enabled outside local dev.

## Final scope

The backend now delivers architecture, project setup, infrastructure, env validation,
Prisma schema/migrations, foundation modules, Google OAuth, encrypted sender CRUD,
campaign scheduling, delayed BullMQ jobs, the atomic Redis limiter, the worker with
restart reconciliation, Slack OAuth/notifications, Elasticsearch indexing/search,
authenticated read APIs, Bull Board, load testing and a full Vitest suite.
