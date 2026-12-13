require("dotenv").config();
const crypto = require("node:crypto");
const Fastify = require("fastify");
const helmet = require("@fastify/helmet");
const rateLimit = require("@fastify/rate-limit");
const { Pool } = require("pg");
const { verifyTransaction } = require("./bakong");
const { loadBakongToken } = require("./secrets");

const required = ["DATABASE_URL", "INTERNAL_WORKER_SECRET", "BAKONG_API_URL", "SECRETS_ENCRYPTION_KEY"];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "false" ? false : { rejectUnauthorized: false },
  max: Number(process.env.PG_POOL_MAX || 3),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || "info" },
  trustProxy: true,
  bodyLimit: 16384
});

app.register(helmet);
app.register(rateLimit, { global: true, max: 60, timeWindow: "1 minute" });

app.get("/health", async (_request, reply) => {
  try {
    await pool.query("SELECT 1");
    return { status: "ok", worker: process.env.WORKER_ID || "rindev-worker" };
  } catch (error) {
    app.log.error({ err: error }, "DB health failed");
    return reply.code(503).send({ status: "degraded" });
  }
});

app.post("/internal/verify", {
  config: { rateLimit: { max: 20, timeWindow: "1 minute" } }
}, async (request, reply) => {
  const expected = Buffer.from(process.env.INTERNAL_WORKER_SECRET, "utf8");
  const supplied = Buffer.from(request.headers["x-rindev-worker-secret"] || "", "utf8");
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return reply.code(401).send({ error: "unauthorized" });
  }

  const body = request.body && typeof request.body === "object" ? request.body : {};
  const { transactionId, md5 } = body;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    typeof transactionId !== "string" ||
    !uuidPattern.test(transactionId) ||
    typeof md5 !== "string" ||
    !/^[a-f0-9]{32}$/i.test(md5)
  ) {
    return reply.code(400).send({ error: "invalid_request" });
  }

  // Defense in depth: only verify the exact MD5 stored on this pending transaction.
  const exists = await pool.query(
    "SELECT id FROM rindev.transactions WHERE id = $1 AND bakong_md5 = $2 AND status = 'pending' LIMIT 1",
    [transactionId, md5]
  );
  if (!exists.rowCount) return reply.code(404).send({ error: "transaction_not_found_or_not_verifiable" });

  try {
    const result = await verifyTransaction({ md5 });
    await pool.query(
      `INSERT INTO rindev.bakong_logs(transaction_id, action, request_md5, response, http_status, error_message)
       VALUES($1, 'verify_khqr', $2, $3::jsonb, 200, NULL)`,
      [transactionId, md5, JSON.stringify(result)]
    );
    // Keep the provider's raw response in the protected database log, not in the customer API response.
    return { ok: true, worker: process.env.WORKER_ID || "rindev-worker", verification_received: true };
  } catch (error) {
    await pool.query(
      `INSERT INTO rindev.bakong_logs(transaction_id, action, request_md5, response, http_status, error_message)
       VALUES($1, 'verify_khqr', $2, $3::jsonb, $4, $5)`,
      [transactionId, md5, error.response == null ? null : JSON.stringify(error.response), error.statusCode || 502, String(error.message).slice(0, 1000)]
    );
    request.log.error({ err: error, transactionId }, "Bakong verification failed");
    return reply.code(502).send({ ok: false, error: "bakong_verification_failed" });
  }
});

async function start() {
  await pool.query("SELECT 1");
  process.env.BAKONG_API_TOKEN = await loadBakongToken(pool);
  await app.listen({ port: Number(process.env.PORT || 10000), host: process.env.HOST || "0.0.0.0" });
}

async function shutdown(signal) {
  app.log.info({ signal }, "Shutting down");
  try {
    await app.close();
    await pool.end();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, "Shutdown failed");
    process.exit(1);
  }
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
start().catch(async (error) => {
  app.log.error({ err: error }, "Startup failed");
  try { await pool.end(); } catch {}
  process.exit(1);
});
