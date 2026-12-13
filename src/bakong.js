const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeBaseUrl(value) {
  return String(value || "").replace(/\/+$/, "");
}

async function verifyTransaction({ md5 }) {
  const baseUrl = normalizeBaseUrl(process.env.BAKONG_API_URL);
  const token = process.env.BAKONG_API_TOKEN;
  const path = process.env.BAKONG_VERIFY_PATH || "/v1/check_transaction_by_md5";

  if (!baseUrl || !token) {
    throw new Error("Missing BAKONG_API_URL or BAKONG_API_TOKEN");
  }
  if (!md5 || typeof md5 !== "string") {
    throw new Error("Job must include a valid md5 string");
  }

  const controller = new AbortController();
  const timeoutMs = Number(process.env.BAKONG_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({ md5 }),
      signal: controller.signal
    });

    const raw = await response.text();
    let body;
    try { body = raw ? JSON.parse(raw) : {}; }
    catch { body = { raw }; }

    if (!response.ok) {
      const error = new Error(`Bakong HTTP ${response.status}`);
      error.statusCode = response.status;
      error.response = body;
      // Retry transient server errors and rate limits; do not retry ordinary client errors.
      error.retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw error;
    }

    return body;
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("Bakong request timed out");
      timeoutError.retryable = true;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { verifyTransaction };
