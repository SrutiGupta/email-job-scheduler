# 🚀 ReachInbox Full-Stack Email Job Scheduler

Production-grade distributed email job scheduler service and dashboard built for the ReachInbox hiring assignment.

- **Frontend**: React (Vite) + Tailwind CSS + TypeScript + Tiptap Editor
- **Backend**: Express.js + TypeScript + Prisma ORM (zero raw SQL queries)
- **Database**: PostgreSQL (Neon Cloud DB)
- **Queue & Scheduler**: BullMQ + Redis (delayed jobs, no cron jobs)
- **SMTP Provider**: Ethereal Email (fake SMTP sandbox)
- **Search Engine**: Elasticsearch (searchable email history)
- **Alerts & Integrations**: Slack OAuth integration for real-time rate limit alerts
- **Dashboard Visibility**: BullMQ Bull-Board live queue UI

---

## 📋 Table of Contents
1. [Architecture Overview](#architecture-overview)
   - [BullMQ Delayed Scheduling (No Cron)](#bullmq-delayed-scheduling-no-cron)
   - [Persistence Across Server Restarts](#persistence-across-server-restarts)
   - [Concurrency & Minimum Delay Throttling](#concurrency--minimum-delay-throttling)
   - [Hourly Rate Limiting & Safe Rescheduling](#hourly-rate-limiting--safe-rescheduling)
   - [Live Slack Rate-Limit Notifications](#live-slack-rate-limit-notifications)
   - [Idempotency & Deduplication](#idempotency--deduplication)
2. [Features Implemented](#features-implemented)
3. [Local Development Setup](#local-development-setup)
   - [Prerequisites](#prerequisites)
   - [Backend Setup](#backend-setup)
   - [BullMQ Worker](#bullmq-worker)
   - [Frontend Setup](#frontend-setup)
4. [Environment Variables](#environment-variables)
5. [API Reference & Queue Monitoring](#api-reference--queue-monitoring)
6. [Design Trade-offs & Assumptions](#design-trade-offs--assumptions)

---

## 🏛 Architecture Overview

### BullMQ Delayed Scheduling (No Cron)
- **Strictly No Cron**: No `node-cron`, `agenda`, OS cron, or setInterval pollers.
- All email schedules are calculated deterministically on campaign creation.
- Each email is enqueued as an individual BullMQ delayed job (`delay = scheduledAt - now`).
- BullMQ uses Redis sorted sets (`zset`) with microsecond timestamps, triggering workers immediately when jobs are due.

### Persistence Across Server Restarts
- If the server or worker crashes or restarts:
  1. **Redis Persistence**: BullMQ delayed jobs in Redis survive restarts.
  2. **Database Reconciliation on Boot**: When the worker boots, `reconcileScheduledEmails()` scans PostgreSQL for any `SCHEDULED` emails that are not yet enqueued in Redis and re-enqueues them with their original calculated delay.
  3. **No Duplicate Sends**: Idempotent state transitions (`SCHEDULED` &rarr; `SENDING` &rarr; `SENT`) ensure that completed or in-flight emails are never re-sent.

### Concurrency & Minimum Delay Throttling
- **Worker Concurrency**: Configurable via `WORKER_CONCURRENCY=5` (parallel jobs processed per worker instance).
- **Inter-Email Delay**: A configurable delay (`MIN_DELAY_BETWEEN_SENDS_MS=2000`) mimics real ESP throttling to protect sender reputation.
- BullMQ rate limiters and atomic Redis keys ensure that parallel workers do not violate throttling rules.

### Hourly Rate Limiting & Safe Rescheduling
- **Per-Sender Quotas**: Configurable via `MAX_EMAILS_PER_HOUR_PER_SENDER=200`.
- **Atomic Counters**: Backed by Redis sliding hour windows (`ratelimit:{senderId}:{hourWindow}`).
- **Zero Job Dropping**: When an hourly quota is reached:
  - Jobs are **NOT dropped or failed**.
  - The job is deferred to the next available hour window while maintaining chronological sequence order.

### Live Slack Rate-Limit Notifications
- Real OAuth 2.0 flow: Users connect Slack via the dashboard button.
- Token and incoming webhook are securely stored per user in PostgreSQL via Prisma.
- The moment a sender hits their hourly quota, the worker immediately triggers `notifyRateLimit()` which posts an alert to the user's connected Slack channel.
- Safe fallback: If Slack is not connected, the rate-limit delay still works safely without crashing.

---

## ✨ Features Implemented

### 🖥 Backend
- [x] **Relational Persistence**: PostgreSQL with Prisma ORM (all queries through type-safe Prisma client).
- [x] **BullMQ Queue**: Redis-backed delayed job queue with concurrency control.
- [x] **Multiple Senders**: Supports multiple Ethereal SMTP senders per account.
- [x] **Elasticsearch Indexing**: Scheduled and sent emails indexed in Elasticsearch for fast search.
- [x] **Bull-Board UI**: Live real-time dashboard at `/admin/queues` for inspecting queue jobs and throughput.
- [x] **Slack OAuth & Webhooks**: Real OAuth connect flow + automated alert dispatch when rate limit is reached.
- [x] **Attachment Support**: Base64 file attachments (images, PDFs, documents) piped into Nodemailer transports.

### 🎨 Frontend
- [x] **Google OAuth Login**: Real Google sign-in with redirect to dashboard; user avatar, name, and email in header.
- [x] **Dashboard Tabs**: Scheduled Emails, Sent Emails, with loading skeletons and empty states.
- [x] **Compose Workflow**:
  - Auto-selects logged-in user's verified sender email.
  - Multi-recipient entry + CSV/text lead list parser with count detection.
  - Rich text editor (headings, bold, italic, lists, quotes, alignment).
  - Configurable start time, delay between emails, and hourly limit.
  - Attachment upload with image thumbnails, document icons, size limits, and remove buttons.
- [x] **Email Detail View**:
  - Matches Figma UI precisely (Subject + Message ID header, star, expandable sender metadata).
  - Sanitized rich HTML body rendering with matching typography.
  - Downloadable attachment thumbnail cards with format and size display.
  - Direct link to inspect generated fake email in Ethereal Sandbox.
- [x] **Live Slack Integration**: Header button with real-time connection status badge and disconnect action.

---

## 🛠 Local Development Setup

### Prerequisites
- Node.js 20+
- Redis (running locally on port 6379 or via Docker)
- PostgreSQL (Neon Cloud or local Docker)
- Elasticsearch (running on port 9200)

```bash
# Clone the repository
git clone https://github.com/SrutiGupta/email-job-scheduler.git
cd email-job-scheduler
```

### 1. Backend Setup
```bash
cd backend
cp .env.example .env
# Fill in your database URL and Google/Slack credentials
npm install
npm run db:generate
npm run db:deploy
npm run senders:create
npm run dev
```

### 2. BullMQ Worker
In a separate terminal:
```bash
cd backend
npm run dev:worker
```

### 3. Frontend Setup
In a third terminal:
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
Open **`http://localhost:5173`** in your browser.

---

## 🔑 Environment Variables

### Backend (`backend/.env`)
| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (Prisma) |
| `REDIS_URL` | Redis connection URL (`redis://localhost:6379`) |
| `FRONTEND_URL` | Origin of the frontend (`http://localhost:5173`) |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret |
| `GOOGLE_REDIRECT_URI` | `http://localhost:4000/auth/google/callback` |
| `SLACK_CLIENT_ID` | Slack App Client ID |
| `SLACK_CLIENT_SECRET` | Slack App Client Secret |
| `SLACK_REDIRECT_URI` | Public HTTPS callback (e.g. ngrok) |
| `JWT_SECRET` | 32+ character secret for state and session tokens |
| `ENCRYPTION_KEY` | 32-byte base64 key for sender credentials |
| `WORKER_CONCURRENCY` | Number of parallel jobs worker executes (default: `5`) |
| `MIN_DELAY_BETWEEN_SENDS_MS` | Minimum gap between consecutive sends (default: `2000`) |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | Sender hourly throttle threshold (default: `200`) |

### Frontend (`frontend/.env`)
| Variable | Description |
|---|---|
| `VITE_API_PROXY` | `http://localhost:4000` (used by Vite dev proxy) |
| `VITE_API_URL` | Leave empty for same-origin relative API requests |

---

## 📊 Live Queue Monitoring

The BullMQ queue dashboard is exposed at:
```
http://localhost:4000/admin/queues
```
Provides real-time visibility into active, waiting, delayed, and completed jobs.

---

## ⚖️ Design Trade-offs & Assumptions

1. **Ethereal Mailbox**: Ethereal Email sandbox accounts are provisioned per sender. All sent emails contain an Ethereal preview link visible in the email detail view.
2. **Stateless OAuth State**: OAuth handshake state tokens are signed with HMAC-SHA256 (`JWT_SECRET`) with a 10-minute TTL. This ensures cross-origin compatibility between localhost and tunnel domains without relying on third-party cookies.
3. **Queue Replay Idempotency**: Schedule requests support an optional `Idempotency-Key` header. If a duplicate request is received, the campaign is returned without duplicating queue jobs or database rows.
