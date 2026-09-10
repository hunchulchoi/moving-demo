import { createHash, randomBytes } from "node:crypto";
const hash = (token) => createHash("sha256").update(token).digest("hex");
export async function issueReviewToken(client, bookingId, { actorStaffAccountId, now = new Date() }) {
  const booking = await client.query("SELECT id FROM booking WHERE id = $1 AND status = 'completed'", [bookingId]);
  if (!booking.rowCount) { const error = new Error("booking not eligible"); error.code = "not_eligible"; throw error; }
  const token = randomBytes(32).toString("base64url");
  await client.query("INSERT INTO review_token (booking_id, token_hash, expires_at, issued_by_staff_account_id) VALUES ($1,$2,$3,$4)", [bookingId, hash(token), new Date(now.getTime() + 1000 * 60 * 60 * 24 * 14), actorStaffAccountId]);
  return token;
}
export async function resolveReviewToken(client, token, { now = new Date() } = {}) {
  const result = await client.query("SELECT booking_id FROM review_token WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2", [hash(token), now]);
  return result.rowCount ? { bookingId: result.rows[0].booking_id } : null;
}
export async function revokeReviewToken(client, token) { await client.query("UPDATE review_token SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [hash(token)]); }
