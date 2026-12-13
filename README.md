# RINDEV Bakong Worker (Web Service)

This worker runs as a Render Web Service (not a Background Worker). The RINDEV Master Backend calls it over authenticated HTTPS.

## Endpoints
- GET /health — checks PostgreSQL.
- POST /internal/verify — internal endpoint; requires x-rindev-worker-secret.

## Environment
Set DATABASE_URL (Neon pooled URL), PGSSL=true, INTERNAL_WORKER_SECRET (same value as Master), BAKONG_API_URL, BAKONG_API_TOKEN, BAKONG_VERIFY_PATH, and WORKER_ID. Never commit real credentials.

## Render
Create a Web Service from this repository, branch main, build command npm install, start command npm start, health check /health.

## Notes
The worker writes the raw Bakong verification response and request metadata to rindev.bakong_logs. It intentionally does not set transactions.status to paid; integrate and validate Bakong's official success response semantics before doing so. Render Free services may sleep, and Master should retry safely.
