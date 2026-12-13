const crypto = require("node:crypto");
function decodeKey(value) {
  if (!value) throw new Error("Missing SECRETS_ENCRYPTION_KEY");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("SECRETS_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  return key;
}
async function loadBakongToken(pool) {
  const { rows } = await pool.query("SELECT ciphertext, nonce, auth_tag FROM rindev.secure_secrets WHERE secret_name = $1 LIMIT 1", ["bakong_api_token"]);
  if (!rows.length) throw new Error("Bakong token not found in rindev.secure_secrets (secret_name=bakong_api_token)");
  const row = rows[0];
  const decipher = crypto.createDecipheriv("aes-256-gcm", decodeKey(process.env.SECRETS_ENCRYPTION_KEY), Buffer.from(row.nonce, "base64"));
  decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8");
}
module.exports = { loadBakongToken };
