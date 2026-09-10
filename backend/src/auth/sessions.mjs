import { createHash, randomBytes } from "node:crypto";

const sessionLifetimeMs = 8 * 60 * 60 * 1000;

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(client, staffAccountId, { now = new Date() } = {}) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + sessionLifetimeMs);
  await client.query(
    `INSERT INTO staff_session (staff_account_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [staffAccountId, hashToken(token), expiresAt],
  );
  return token;
}

export async function findActiveSession(client, token, { now = new Date() } = {}) {
  if (!token) return null;
  const { rows } = await client.query(
    `SELECT s.staff_account_id, a.role
       FROM staff_session s
       JOIN staff_account a ON a.id = s.staff_account_id
      WHERE s.token_hash = $1
        AND s.invalidated_at IS NULL
        AND s.expires_at > $2
        AND a.is_active = true`,
    [hashToken(token), now],
  );
  if (rows.length === 0) return null;
  return { staffAccountId: rows[0].staff_account_id, role: rows[0].role };
}
