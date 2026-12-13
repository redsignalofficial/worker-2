const { Worker } = require("bullmq");
const IORedis = require("ioredis");
const { verifyTransaction } = require("./bakong");
const { initializeDatabase, saveResult, closeDatabase } = require("./db");

if (!process.env.REDIS_URL) {
  throw new Error("Missing required environment variable: REDIS_URL");
}

const queueName = process.env.QUEUE_NAME || "rindev-transactions";
const workerId = process.env.WORKER_ID || "worker-2";
const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || 2));
const limiterMax = Math.max(1, Number(process.env.BAKONG_RATE_LIMIT_MAX || 90));
const limiterDuration = Math.max(1000, Number(process.env.BAKONG_RATE_LIMIT_DURATION_MS || 86_400_000));

const connection = new IORedis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  retryStrategy(times) { return Math.min(times * 500, 5000); }
});

let shuttingDown = false;

async function processJob(job) {
  if (shuttingDown) throw new Error("Worker is shutting down");

  const { md5, type = "verify_khqr" } = job.data || {};
  if (!["verify_khqr", "check_status"].includes(type)) {
    throw new Error(`Unsupported job type: ${type}`);
  }
  if (typeof md5 !== "string" || !md5.trim()) {
    throw new Error("Job data must include md5");
  }

  console.log(`[${workerId}] Processing ${job.id} (${type})`);
  try {
    const result = await verifyTransaction({ md5: md5.trim() });
    await saveResult({ jobId: String(job.id), md5, jobType: type, result });
    return { jobId: String(job.id), md5, result };
  } catch (error) {
    const retryable = error.retryable !== false;
    if (!retryable || job.attemptsMade + 1 >= (job.opts.attempts || 1)) {
      await saveResult({
        jobId: String(job.id),
        md5,
        jobType: type,
        error: error.message,
        result: error.response || null
      });
    }
    throw error;
  }
}

async function main() {
  await connection.ping();
  await initializeDatabase();

  const worker = new Worker(queueName, processJob, {
    connection,
    concurrency,
    limiter: { max: limiterMax, duration: limiterDuration },
    autorun: true
  });

  worker.on("ready", () => console.log(`[${workerId}] Ready; queue=${queueName}; concurrency=${concurrency}`));
  worker.on("completed", (job) => console.log(`[${workerId}] Completed job ${job.id}`));
  worker.on("failed", (job, error) => console.error(`[${workerId}] Failed job ${job?.id}: ${error.message}`));
  worker.on("error", (error) => console.error(`[${workerId}] Worker error:`, error));

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[${workerId}] ${signal} received; draining active jobs...`);
    try {
      await worker.close();
      await connection.quit();
      await closeDatabase();
      console.log(`[${workerId}] Shutdown complete.`);
      process.exit(0);
    } catch (error) {
      console.error(`[${workerId}] Shutdown error:`, error);
      process.exit(1);
    }
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

main().catch(async (error) => {
  console.error("[worker] Startup failed:", error);
  try { await connection.quit(); } catch {}
  try { await closeDatabase(); } catch {}
  process.exit(1);
});
