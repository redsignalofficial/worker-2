# RINDEV Bakong Background Worker 2

Node.js + BullMQ worker for processing RINDEV Bakong transaction-check jobs.

## Features
- BullMQ queue consumer; no public HTTP port.
- Configurable Bakong endpoint, bearer token, timeout, and retry-aware HTTP errors.
- Shared BullMQ queue rate limiter with Worker 1 when both use the same Redis queue.
- Optional PostgreSQL persistence.
- Graceful SIGTERM/SIGINT shutdown.
- Environment-based configuration; no credentials committed.

## Job contract
The Master API enqueues jobs to `rindev-transactions` (or `QUEUE_NAME`). Example payload:
```json
{ "md5": "transaction-md5", "type": "verify_khqr" }
```
Allowed types: `verify_khqr`, `check_status`. Both currently call `BAKONG_VERIFY_PATH`; configure and verify a distinct official status-check endpoint before using a separate status API.

Use a deterministic BullMQ `jobId` from the Master API for idempotent enqueueing.

## Render deployment
Create a Background Worker service from this repository:
- Service name: `rindev-worker-2`
- Environment: `WORKER_ID=worker-2`

Use the same `REDIS_URL`, `QUEUE_NAME`, `BAKONG_RATE_LIMIT_MAX`, and `BAKONG_RATE_LIMIT_DURATION_MS` as Worker 1.

Build command: `npm ci`
Start command: `npm start`

Required environment variables: `REDIS_URL`, `BAKONG_API_URL`, `BAKONG_API_TOKEN`. See `.env.example`.

## Production notes
- Confirm the exact Bakong endpoint, request payload, authentication method, and permitted request quota with Bakong before production use.
- This worker is not the public API. A separate Master API must authenticate customers, validate requests, enqueue jobs, and expose results/webhooks.
- Configure PostgreSQL for durable transaction records in production.
- Never commit real API tokens, database URLs, or Redis credentials.
