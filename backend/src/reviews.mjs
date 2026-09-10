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
export async function submitReview(client, token, input, { now = new Date() } = {}) {
  if (!Number.isInteger(input?.rating) || input.rating < 1 || input.rating > 5 || typeof input?.body !== "string" || !input.body.trim() || typeof input?.consentedForPublication !== "boolean") { const error = new Error("invalid review"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    const link = await client.query("SELECT booking_id FROM review_token WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 FOR UPDATE", [hash(token), now]);
    if (!link.rowCount) { const error = new Error("invalid token"); error.code = "invalid_token"; throw error; }
    await client.query("INSERT INTO review (booking_id, rating, body, consented_for_publication, status) VALUES ($1,$2,$3,$4,'pending')", [link.rows[0].booking_id, input.rating, input.body.trim(), input.consentedForPublication]);
    await client.query("COMMIT"); return { status: "pending" };
  } catch (error) { await client.query("ROLLBACK"); if (error.code === "23505") error.code = "review_exists"; throw error; }
}
function maskName(name) { return name.length <= 1 ? "*" : `${name[0]}*${name.at(-1)}`; }
export async function listPublicReviews(client) {
  const reviews = await client.query(
    `SELECT r.rating, r.body, c.full_name, i.move_type, i.origin_summary
       FROM review r JOIN booking b ON b.id = r.booking_id JOIN estimate e ON e.id = b.estimate_id
       JOIN intake i ON i.id = e.intake_id JOIN customer c ON c.id = i.customer_id
      WHERE r.status = 'published' AND r.consented_for_publication = true
      ORDER BY r.created_at DESC, r.id DESC`,
  );
  return reviews.rows.map((review) => ({ rating: review.rating, body: review.body, customerName: maskName(review.full_name), moveType: review.move_type, originSummary: review.origin_summary }));
}
