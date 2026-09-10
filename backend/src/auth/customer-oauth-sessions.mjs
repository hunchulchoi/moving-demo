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
