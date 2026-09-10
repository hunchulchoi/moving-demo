export async function createEstimateVersion(client, intakeId, input, { actorStaffAccountId }) {
  if (!Number.isInteger(input?.amountKrw) || input.amountKrw < 0 || !["draft", "accepted"].includes(input?.status)) { const error = new Error("invalid estimate"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    await client.query("SELECT id FROM intake WHERE id = $1 FOR UPDATE", [intakeId]);
    const version = await client.query("SELECT coalesce(max(version), 0) + 1 AS version FROM estimate WHERE intake_id = $1", [intakeId]);
    const result = await client.query(
      `INSERT INTO estimate (intake_id, status, amount_krw, version, is_mock, work_conditions, created_by_staff_account_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, version`,
      [intakeId, input.status, input.amountKrw, version.rows[0].version, Boolean(input.isMock), input.workConditions ?? {}, actorStaffAccountId],
    );
    await client.query("COMMIT");
    return { id: result.rows[0].id, version: result.rows[0].version };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function createBookingFromEstimate(client, estimateId, input, { actorStaffAccountId }) {
  if (!input?.startsAt || !input?.endsAt) { const error = new Error("booking times required"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    const estimate = await client.query("SELECT id, intake_id, status, is_mock FROM estimate WHERE id = $1 FOR UPDATE", [estimateId]);
    if (estimate.rowCount === 0 || estimate.rows[0].status !== "accepted" || estimate.rows[0].is_mock) { const error = new Error("estimate not bookable"); error.code = "not_bookable"; throw error; }
    const result = await client.query("INSERT INTO booking (estimate_id, status, starts_at, ends_at) VALUES ($1, 'scheduled', $2, $3) RETURNING id, status", [estimateId, input.startsAt, input.endsAt]);
    await client.query("UPDATE intake SET status = 'booking_pending', updated_at = now() WHERE id = $1", [estimate.rows[0].intake_id]);
    await client.query("INSERT INTO audit_event (actor_staff_account_id, action, entity_type, entity_id) VALUES ($1, 'booking.created', 'booking', $2)", [actorStaffAccountId, result.rows[0].id]);
    await client.query("COMMIT"); return { id: result.rows[0].id, status: result.rows[0].status };
  } catch (error) { await client.query("ROLLBACK"); if (error.code === "23505") error.code = "booking_exists"; throw error; }
}

export async function listEstimateVersions(client, intakeId) {
  const estimates = await client.query(
    `SELECT id, version, status, amount_krw, is_mock, work_conditions, created_at
       FROM estimate WHERE intake_id = $1 ORDER BY version DESC`,
    [intakeId],
  );
  return estimates.rows.map((estimate) => ({
    id: estimate.id,
    version: estimate.version,
    status: estimate.status,
    amountKrw: estimate.amount_krw,
    isMock: estimate.is_mock,
    workConditions: estimate.work_conditions,
    createdAt: estimate.created_at.toISOString(),
  }));
}

export async function issueEstimateAccessToken(client, estimateId, { actorStaffAccountId, now = new Date() }) {
  await client.query("BEGIN");
  try {
    const estimate = await client.query("SELECT id FROM estimate WHERE id=$1 AND status='accepted' AND is_mock=false FOR UPDATE", [estimateId]);
    if (!estimate.rowCount) { const error = new Error("estimate not eligible"); error.code = "not_eligible"; throw error; }
    await client.query("UPDATE estimate_access_token SET revoked_at=$2 WHERE estimate_id=$1 AND revoked_at IS NULL", [estimateId, now]);
    const token = randomBytes(32).toString("base64url");
    await client.query("INSERT INTO estimate_access_token (estimate_id,token_hash,expires_at,issued_by_staff_account_id) VALUES ($1,$2,$3,$4)", [estimateId, hashToken(token), new Date(now.getTime() + 1000 * 60 * 60 * 24 * 14), actorStaffAccountId]);
    await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id) VALUES ($1,'estimate.access_link_issued','estimate',$2)", [actorStaffAccountId, estimateId]);
    await client.query("COMMIT");
    return token;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function revokeEstimateAccessToken(client, token, { actorStaffAccountId } = {}) {
  await client.query("BEGIN");
  try {
    const result = await client.query("UPDATE estimate_access_token SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING estimate_id", [hashToken(token)]);
    if (result.rowCount && actorStaffAccountId) await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id) VALUES ($1,'estimate.access_link_revoked','estimate',$2)", [actorStaffAccountId, result.rows[0].estimate_id]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}

export async function resolveEstimateAccessToken(client, token, { now = new Date() } = {}) {
  const result = await client.query(
    `SELECT e.status, e.amount_krw, e.version, e.work_conditions, i.status AS intake_status, i.move_type, i.origin_summary, i.destination_summary
       FROM estimate_access_token token
       JOIN estimate e ON e.id=token.estimate_id
       JOIN intake i ON i.id=e.intake_id
      WHERE token.token_hash=$1 AND token.revoked_at IS NULL AND token.expires_at>$2
        AND e.status='accepted' AND e.is_mock=false`,
    [hashToken(token), now],
  );
  if (!result.rowCount) return null;
  const row = result.rows[0];
  return { estimate: { status: row.status, amountKrw: row.amount_krw, version: row.version, workConditions: row.work_conditions }, consultationStatus: row.intake_status, move: { moveType: row.move_type, originSummary: row.origin_summary, destinationSummary: row.destination_summary } };
}
import { createHash, randomBytes } from "node:crypto";

const hashToken = (token) => createHash("sha256").update(token).digest("hex");
