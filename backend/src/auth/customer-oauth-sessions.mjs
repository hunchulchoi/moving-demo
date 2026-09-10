import { createHash, randomBytes } from "node:crypto";

const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const hashToken = (token) => createHash("sha256").update(token).digest("hex");

export async function upsertKakaoIdentity(client, { subject, nickname }) {
  const { rows: [identity] } = await client.query(
    `INSERT INTO customer_oauth_identity (provider, provider_subject, nickname)
     VALUES ('kakao', $1, $2)
     ON CONFLICT (provider, provider_subject)
     DO UPDATE SET nickname = EXCLUDED.nickname, updated_at = now()
     RETURNING id, provider_subject, nickname, customer_id`,
    [subject, nickname],
  );
  return identity;
}

export async function createCustomerOAuthSession(client, identityId, { now = new Date() } = {}) {
  const token = randomBytes(32).toString("base64url");
  await client.query(
    "INSERT INTO customer_oauth_session (customer_oauth_identity_id, token_hash, expires_at) VALUES ($1, $2, $3)",
    [identityId, hashToken(token), new Date(now.getTime() + sessionLifetimeMs)],
  );
  return token;
}

export async function findCustomerOAuthSession(client, token, { now = new Date() } = {}) {
  if (!token) return null;
  const { rows: [session] } = await client.query(
    `SELECT i.id, i.provider, i.provider_subject, i.nickname, i.customer_id
       FROM customer_oauth_session s
       JOIN customer_oauth_identity i ON i.id = s.customer_oauth_identity_id
      WHERE s.token_hash = $1 AND s.invalidated_at IS NULL AND s.expires_at > $2`,
    [hashToken(token), now],
  );
  return session ?? null;
}

export async function invalidateCustomerOAuthSession(client, token, { now = new Date() } = {}) {
  if (!token) return;
  await client.query("UPDATE customer_oauth_session SET invalidated_at = $2 WHERE token_hash = $1 AND invalidated_at IS NULL", [hashToken(token), now]);
}

export async function linkCustomerOAuthIdentity(client, identityId, phone) {
  if (typeof phone !== "string" || !/^\d{9,15}$/.test(phone)) { const error = new Error("validation_error"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    const { rows: [identity] } = await client.query("SELECT customer_id FROM customer_oauth_identity WHERE id = $1 FOR UPDATE", [identityId]);
    if (!identity) { const error = new Error("unauthenticated"); error.code = "unauthenticated"; throw error; }
    if (identity.customer_id) { const error = new Error("customer_already_linked"); error.code = "customer_already_linked"; throw error; }
    const { rows: [customer] } = await client.query("SELECT id FROM customer WHERE phone = $1 ORDER BY id LIMIT 1 FOR UPDATE", [phone]);
    if (!customer) { const error = new Error("customer_not_found"); error.code = "customer_not_found"; throw error; }
    await client.query("UPDATE customer_oauth_identity SET customer_id = $2, updated_at = now() WHERE id = $1", [identityId, customer.id]);
    await client.query("COMMIT");
    return { customerLinked: true };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}
