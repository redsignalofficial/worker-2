const { Pool } = require("pg");

let pool;

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === "false" ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX || 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });
  }
  return pool;
}

async function initializeDatabase() {
  const db = getPool();
  if (!db) {
    console.warn("[db] DATABASE_URL not set; persistence is disabled.");
    return;
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS rindev_bakong_checks (
      id BIGSERIAL PRIMARY KEY,
      job_id TEXT NOT NULL UNIQUE,
      transaction_md5 TEXT NOT NULL,
      job_type TEXT NOT NULL,
      result JSONB,
      error TEXT,
      checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS rindev_bakong_checks_md5_idx
      ON rindev_bakong_checks (transaction_md5);
  `);
  console.log("[db] Database schema is ready.");
}

async function saveResult({ jobId, md5, jobType, result, error }) {
  const db = getPool();
  if (!db) return;
  await db.query(
    `INSERT INTO rindev_bakong_checks (job_id, transaction_md5, job_type, result, error, checked_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
     ON CONFLICT (job_id) DO UPDATE SET
       result = EXCLUDED.result,
       error = EXCLUDED.error,
       checked_at = NOW()`,
    [jobId, md5, jobType, result == null ? null : JSON.stringify(result), error || null]
  );
}

async function closeDatabase() {
  if (pool) await pool.end();
}

module.exports = { initializeDatabase, saveResult, closeDatabase };
