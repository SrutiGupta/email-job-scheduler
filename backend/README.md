# Email Job Scheduler - Backend

Backend for the ReachInbox email job scheduler. It includes Google OAuth, encrypted
sender management, delayed scheduling, a rate-limited worker, Slack notifications,
Elasticsearch search, read APIs and Bull Board.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the design and the changes made to the
reference implementation.

## Requirements

- Node.js 20.19+ (Node 22 recommended)
- Docker with Docker Compose

## Local setup

```bash
# from the workspace root
docker compose up -d

cd backend
cp .env.example .env
# fill JWT_SECRET, ENCRYPTION_KEY, GOOGLE_*, SLACK_*, BULL_BOARD_*
npm install
npm run db:deploy
npm run senders:create
npm run dev
```

Run the worker in a second terminal:

```bash
npm run dev:worker
```

The API starts on `http://localhost:4000`. Health endpoints:

- `GET /health/live` - process is running.
- `GET /health/ready` - Postgres, Redis and Elasticsearch are reachable (503 otherwise).

Compose publishes Postgres on host port `5433` because a local PostgreSQL installation
often owns `5432`; the container still listens on `5432` internally. The init script
also creates `scheduler_test`. Vitest points at that database and at Redis database
index `1`, so tests never touch development data.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | API with tsx watch |
| `npm run dev:worker` | Worker with tsx watch |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled API |
| `npm run start:worker` | Run the compiled worker |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Vitest suite |
| `npm run db:migrate` | Create/apply a development migration |
| `npm run db:deploy` | Apply committed migrations |
| `npm run db:generate` | Regenerate the Prisma client |
| `npm run senders:create` | Create Ethereal senders for the first user |
| `npm run load-test -- 1000 20 0` | Schedule a 1000-email campaign for the first sender |

## API

- `GET /auth/google`, `/auth/google/callback`, `/auth/me`, `POST /auth/logout`
- `GET /auth/slack`, `/auth/slack/callback`, `GET/DELETE /api/slack`
- `GET/POST /api/senders`, `GET/PATCH/DELETE /api/senders/:id`
- `POST /api/emails/schedule` with optional `Idempotency-Key`
- `GET /api/emails/scheduled`, `/api/emails/sent`, `/api/emails/counts`, `/api/emails/:id`
- `GET /api/search?q=...` searches sent emails in Elasticsearch
- `GET /health/live`, `GET /health/ready`
- `/admin/queues` serves Bull Board behind basic auth

## Credentials

No credentials are committed. The server validates every required variable at startup
and exits with a clear message when one is missing or too weak. Google, Slack and Bull
Board credentials are optional in development and required when `NODE_ENV=production`.

### Google OAuth client

1. Open <https://console.cloud.google.com/apis/credentials>.
2. Configure the OAuth consent screen (External) and add your account as a test user.
3. Create credentials -> OAuth client ID -> **Web application**.
4. Add `http://localhost:4000/auth/google/callback` as an authorised redirect URI.
5. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
   Keep `GOOGLE_REDIRECT_URI` identical to the value registered in Google.

### Slack app

1. Open <https://api.slack.com/apps> and create an app from scratch.
2. Under **OAuth & Permissions**, add the redirect URL
   `http://localhost:4000/auth/slack/callback`.
3. Add the `incoming-webhook` bot scope.
4. Copy the client ID and secret into `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`.

Slack may reject non-HTTPS redirect URLs. If it does, expose the local API over HTTPS
with a tunnel, for example:

```bash
cloudflared tunnel --url http://localhost:4000
# or: ngrok http 4000
```

Register `<tunnel-url>/auth/slack/callback` in Slack and set
`SLACK_REDIRECT_URI=<tunnel-url>/auth/slack/callback`. The tunnel URL changes when the
tunnel restarts, so update both places together.

### Ethereal SMTP

There is no signup. The `senders:create` script calls
`nodemailer.createTestAccount()` for each sender; Ethereal returns a throwaway SMTP
host, port, user and password. The password is encrypted with `ENCRYPTION_KEY` before it
is stored in Postgres. Sent messages can be viewed through the Ethereal preview URL
returned by Nodemailer, or by logging in at <https://ethereal.email> with the generated
account.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | no | `development`, `production` or `test` |
| `PORT` | no | API port, default `4000` |
| `DATABASE_URL` | yes | Postgres connection string |
| `REDIS_URL` | yes | Redis connection string |
| `FRONTEND_URL` | no | CORS origin and redirect target |
| `TRUST_PROXY` | no | `true` only behind a trusted proxy |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | production | Google OAuth |
| `GOOGLE_REDIRECT_URI` | no | Must match the Google console |
| `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` | production | Slack OAuth |
| `SLACK_REDIRECT_URI` | no | Must match the Slack app |
| `JWT_SECRET` | yes | At least 32 characters |
| `ENCRYPTION_KEY` | yes | Base64 of exactly 32 bytes |
| `ELASTICSEARCH_URL` | no | Default `http://localhost:9200` |
| `ELASTICSEARCH_INDEX` | no | Default `emails` |
| `BULL_BOARD_USER` / `BULL_BOARD_PASSWORD` | production | Bull Board basic auth |
| `WORKER_CONCURRENCY` | no | Default `5` |
| `MIN_DELAY_BETWEEN_SENDS_MS` | no | Default `2000` |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | no | Default `200` |
| `SEND_MAX_ATTEMPTS` | no | Default `3` |
