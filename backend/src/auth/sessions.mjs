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

export async function invalidateSession(client, token, { now = new Date() } = {}) {
  if (!token) return;
  await client.query(
    `UPDATE staff_session
        SET invalidated_at = $2
      WHERE token_hash = $1
        AND invalidated_at IS NULL`,
    [hashToken(token), now],
  );
}

export async function disableStaffAccount(client, staffAccountId, {
  now = new Date(),
  actorStaffAccountId = null,
  reason = null,
} = {}) {
  await client.query("BEGIN");
  try {
    await client.query(
      "UPDATE staff_account SET is_active = false, updated_at = $2 WHERE id = $1",
      [staffAccountId, now],
    );
    await client.query(
      `UPDATE staff_session
          SET invalidated_at = $2
        WHERE staff_account_id = $1
          AND invalidated_at IS NULL`,
      [staffAccountId, now],
    );
    if (actorStaffAccountId) {
      await client.query(
        `INSERT INTO audit_event (
          actor_staff_account_id, action, entity_type, entity_id, reason, before_data, after_data
        ) VALUES ($1, 'staff.disabled', 'staff_account', $2, $3, $4, $5)`,
        [actorStaffAccountId, staffAccountId, reason, { isActive: true }, { isActive: false }],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function changeStaffRole(client, staffAccountId, {
  actorStaffAccountId,
  role,
  reason,
  now = new Date(),
}) {
  await client.query("BEGIN");
  try {
    const { rows: [staff] } = await client.query(
      "SELECT role FROM staff_account WHERE id = $1 FOR UPDATE",
      [staffAccountId],
    );
    if (!staff) {
      const error = new Error("staff account not found");
      error.code = "not_found";
      throw error;
    }
    await client.query(
      "UPDATE staff_account SET role = $2, updated_at = $3 WHERE id = $1",
      [staffAccountId, role, now],
    );
    await client.query(
      `INSERT INTO audit_event (
        actor_staff_account_id, action, entity_type, entity_id, reason, before_data, after_data
      ) VALUES ($1, 'staff.role_changed', 'staff_account', $2, $3, $4, $5)`,
      [actorStaffAccountId, staffAccountId, reason, { role: staff.role }, { role }],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
