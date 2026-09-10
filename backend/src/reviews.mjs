import { createHash, randomBytes } from "node:crypto";
import { createAttachment } from "./storage/attachments.mjs";
const hash = (token) => createHash("sha256").update(token).digest("hex");
export async function issueReviewToken(client, bookingId, { actorStaffAccountId, now = new Date() }) {
  await client.query('BEGIN');
  try {
    const booking = await client.query("SELECT id FROM booking WHERE id = $1 AND status = 'completed' FOR UPDATE", [bookingId]);
    if (!booking.rowCount) { const error = new Error("booking not eligible"); error.code = "not_eligible"; throw error; }
    await client.query("UPDATE review_token SET revoked_at=$2 WHERE booking_id=$1 AND revoked_at IS NULL", [bookingId, now]);
    const token = randomBytes(32).toString("base64url");
    await client.query("INSERT INTO review_token (booking_id, token_hash, expires_at, issued_by_staff_account_id) VALUES ($1,$2,$3,$4)", [bookingId, hash(token), new Date(now.getTime() + 1000 * 60 * 60 * 24 * 14), actorStaffAccountId]);
    await client.query('COMMIT'); return token;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
export async function resolveReviewToken(client, token, { now = new Date() } = {}) {
  const result = await client.query("SELECT booking_id FROM review_token WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2", [hash(token), now]);
  return result.rowCount ? { bookingId: result.rows[0].booking_id } : null;
}
export async function revokeReviewToken(client, token) { await client.query("UPDATE review_token SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [hash(token)]); }
export async function withdrawReviewPublicationConsent(client, token, { now = new Date() } = {}) {
  await client.query('BEGIN');
  try {
    const link = await client.query("SELECT booking_id FROM review_token WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>$2 FOR UPDATE", [hash(token), now]);
    if (!link.rowCount) { const error = new Error('invalid token'); error.code = 'invalid_token'; throw error; }
    const review = await client.query("SELECT id,status,consented_for_publication FROM review WHERE booking_id=$1 FOR UPDATE", [link.rows[0].booking_id]);
    if (!review.rowCount) { const error = new Error('not found'); error.code = 'not_found'; throw error; }
    const current = review.rows[0];
    await client.query("UPDATE review SET consented_for_publication=false, status=CASE WHEN status='published' THEN 'blinded' ELSE status END, updated_at=now() WHERE id=$1", [current.id]);
    await client.query('DELETE FROM featured_review WHERE review_id=$1', [current.id]);
    await client.query("INSERT INTO audit_event (action,entity_type,entity_id,reason,before_data,after_data) VALUES ('review.publication_consent_withdrawn','review',$1,'customer_request',$2,$3)", [current.id, { status: current.status, consentedForPublication: current.consented_for_publication }, { status: current.status === 'published' ? 'blinded' : current.status, consentedForPublication: false }]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
export async function createReviewAttachmentUpload(client, token, input, { bucket, now = new Date() }) {
  await client.query("BEGIN");
  try {
    const link = await client.query("SELECT id FROM review_token WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 FOR UPDATE", [hash(token), now]);
    if (!link.rowCount) { const error = new Error("invalid token"); error.code = "invalid_token"; throw error; }
    const attachment = await createAttachment(client, { ...input, purpose: "customer_review", entityType: "review_token", entityId: link.rows[0].id }, { bucket });
    await client.query("INSERT INTO review_token_attachment (review_token_id, attachment_id) VALUES ($1,$2)", [link.rows[0].id, attachment.id]);
    await client.query("COMMIT"); return attachment;
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}
export async function canConfirmReviewAttachmentUpload(client, token, attachmentId, { now = new Date() } = {}) {
  const result = await client.query(
    `SELECT a.id
       FROM review_token rt
       JOIN review_token_attachment rta ON rta.review_token_id=rt.id
       JOIN attachment a ON a.id=rta.attachment_id
      WHERE rt.token_hash=$1 AND rt.revoked_at IS NULL AND rt.expires_at>$2
        AND a.id=$3 AND a.deleted_at IS NULL`,
    [hash(token), now, attachmentId],
  );
  return result.rowCount > 0;
}
export async function submitReview(client, token, input, { now = new Date() } = {}) {
  const attachmentIds = input?.attachmentIds ?? [];
  const normalizedAttachmentIds = Array.isArray(attachmentIds) ? attachmentIds.map(String) : [];
  if (!Number.isInteger(input?.rating) || input.rating < 1 || input.rating > 5 || typeof input?.body !== "string" || !input.body.trim() || typeof input?.consentedForPublication !== "boolean" || !Array.isArray(attachmentIds) || attachmentIds.length > 3 || normalizedAttachmentIds.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(normalizedAttachmentIds).size !== normalizedAttachmentIds.length) { const error = new Error("invalid review"); error.code = "validation_error"; throw error; }
  await client.query("BEGIN");
  try {
    const link = await client.query("SELECT id, booking_id FROM review_token WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 FOR UPDATE", [hash(token), now]);
    if (!link.rowCount) { const error = new Error("invalid token"); error.code = "invalid_token"; throw error; }
    const { rows: [review] } = await client.query("INSERT INTO review (booking_id, rating, body, consented_for_publication, status) VALUES ($1,$2,$3,$4,'pending') RETURNING id", [link.rows[0].booking_id, input.rating, input.body.trim(), input.consentedForPublication]);
    if (normalizedAttachmentIds.length) {
      const attachments = await client.query("SELECT rta.attachment_id FROM review_token_attachment rta JOIN attachment a ON a.id=rta.attachment_id WHERE rta.review_token_id = $1 AND rta.attachment_id = ANY($2::bigint[]) AND a.uploaded_at IS NOT NULL AND a.deleted_at IS NULL FOR UPDATE", [link.rows[0].id, normalizedAttachmentIds]);
      if (attachments.rowCount !== normalizedAttachmentIds.length) { const error = new Error("invalid attachment"); error.code = "invalid_attachment"; throw error; }
      await client.query("UPDATE attachment SET entity_type = 'review', entity_id = $1 WHERE id = ANY($2::bigint[])", [review.id, normalizedAttachmentIds]);
      await client.query("INSERT INTO review_attachment (review_id, attachment_id) SELECT $1, unnest($2::bigint[])", [review.id, normalizedAttachmentIds]);
    }
    await client.query("COMMIT"); return { status: "pending" };
  } catch (error) { await client.query("ROLLBACK"); if (error.code === "23505") error.code = "review_exists"; throw error; }
}
function maskName(name) { return name.length <= 1 ? "*" : `${name[0]}*${name.at(-1)}`; }
export async function listPublicReviews(client, { moveType, hasPhoto } = {}) {
  if (moveType !== undefined && !['household', 'studio', 'office', 'storage'].includes(moveType)) { const error = new Error('invalid move type'); error.code = 'validation_error'; throw error; }
  if (hasPhoto !== undefined && typeof hasPhoto !== 'boolean') { const error = new Error('invalid photo filter'); error.code = 'validation_error'; throw error; }
  const reviews = await client.query(
    `SELECT r.rating, r.body, r.created_at, c.full_name, i.move_type, i.origin_summary
       FROM review r JOIN booking b ON b.id = r.booking_id JOIN estimate e ON e.id = b.estimate_id
       JOIN intake i ON i.id = e.intake_id JOIN customer c ON c.id = i.customer_id
      WHERE r.status = 'published' AND r.consented_for_publication = true
        AND ($1::text IS NULL OR i.move_type = $1)
        AND ($2::boolean IS NULL OR $2 = EXISTS (SELECT 1 FROM review_attachment ra JOIN attachment a ON a.id = ra.attachment_id WHERE ra.review_id = r.id AND a.deleted_at IS NULL))
      ORDER BY r.created_at DESC, r.id DESC`,
    [moveType ?? null, hasPhoto ?? null],
  );
  return reviews.rows.map((review) => ({ rating: review.rating, body: review.body, customerName: maskName(review.full_name), moveType: review.move_type, originSummary: review.origin_summary, createdAt: review.created_at.toISOString() }));
}
export async function getPublicReviewDetail(client, reviewId) {
  const result = await client.query(
    `SELECT r.id, r.rating, r.body, r.created_at, c.full_name, i.move_type, i.origin_summary, reply.body AS reply_body
       FROM review r JOIN booking b ON b.id = r.booking_id JOIN estimate e ON e.id = b.estimate_id
       JOIN intake i ON i.id = e.intake_id JOIN customer c ON c.id = i.customer_id
       LEFT JOIN review_admin_reply reply ON reply.review_id = r.id
      WHERE r.id = $1 AND r.status = 'published' AND r.consented_for_publication = true`,
    [reviewId],
  );
  if (!result.rowCount) return null;
  const review = result.rows[0];
  const photos = await client.query("SELECT a.id, a.content_type FROM review_attachment ra JOIN attachment a ON a.id=ra.attachment_id WHERE ra.review_id=$1 AND a.deleted_at IS NULL ORDER BY a.id", [reviewId]);
  return { id: review.id, rating: review.rating, body: review.body, customerName: maskName(review.full_name), moveType: review.move_type, originSummary: review.origin_summary, createdAt: review.created_at.toISOString(), adminReply: review.reply_body ?? null, photos: photos.rows.map((photo) => ({ id: photo.id, contentType: photo.content_type })) };
}
function toPublicReview(review) { return { rating: review.rating, body: review.body, customerName: maskName(review.full_name), moveType: review.move_type, originSummary: review.origin_summary }; }
export async function getAdminReviewDetail(client, reviewId) {
  const result = await client.query(`SELECT r.id, r.rating, r.body, r.status, r.consented_for_publication, r.created_at, b.id AS booking_id, c.full_name, c.phone, reply.body AS reply_body FROM review r JOIN booking b ON b.id=r.booking_id JOIN estimate e ON e.id=b.estimate_id JOIN intake i ON i.id=e.intake_id JOIN customer c ON c.id=i.customer_id LEFT JOIN review_admin_reply reply ON reply.review_id=r.id WHERE r.id=$1`, [reviewId]);
  if (!result.rowCount) return null;
  const review = result.rows[0]; const photos = await client.query("SELECT a.id,a.content_type,a.byte_size FROM review_attachment ra JOIN attachment a ON a.id=ra.attachment_id WHERE ra.review_id=$1 AND a.deleted_at IS NULL ORDER BY a.id", [reviewId]);
  return { id: review.id, bookingId: review.booking_id, rating: review.rating, body: review.body, status: review.status, consentedForPublication: review.consented_for_publication, createdAt: review.created_at.toISOString(), customer: { fullName: review.full_name, phone: review.phone }, adminReply: review.reply_body ?? null, photos: photos.rows.map((photo) => ({ id: photo.id, contentType: photo.content_type, byteSize: photo.byte_size })) };
}
export async function getFeaturedReviews(client) {
  const reviews = await client.query(
    `SELECT r.rating, r.body, c.full_name, i.move_type, i.origin_summary
       FROM featured_review f JOIN review r ON r.id = f.review_id
       JOIN booking b ON b.id = r.booking_id JOIN estimate e ON e.id = b.estimate_id
       JOIN intake i ON i.id = e.intake_id JOIN customer c ON c.id = i.customer_id
      WHERE r.status = 'published' AND r.consented_for_publication = true
      ORDER BY f.position`,
  );
  return reviews.rows.map(toPublicReview);
}
export async function getFeaturedReviewConfiguration(client) {
  const { rows: [state] } = await client.query('SELECT version FROM featured_review_state WHERE id=true');
  const reviews = await client.query('SELECT review_id FROM featured_review ORDER BY position');
  return { version: Number(state.version), reviewIds: reviews.rows.map((review) => review.review_id) };
}
export async function replaceFeaturedReviews(client, input, { actorStaffAccountId }) {
  const reviewIds = input?.reviewIds;
  const normalizedIds = Array.isArray(reviewIds) ? reviewIds.map(String) : [];
  if (!Array.isArray(reviewIds) || normalizedIds.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(normalizedIds).size !== normalizedIds.length || !Number.isInteger(input?.version) || input.version < 0) { const error = new Error('invalid featured reviews'); error.code = 'validation_error'; throw error; }
  await client.query('BEGIN');
  try {
    const actor = await client.query("SELECT id FROM staff_account WHERE id=$1 AND role='admin' AND is_active=true", [actorStaffAccountId]); if (!actor.rowCount) { const error = new Error('forbidden'); error.code = 'forbidden'; throw error; }
    const { rows: [state] } = await client.query('SELECT version FROM featured_review_state WHERE id=true FOR UPDATE');
    if (Number(state.version) !== input.version) { const error = new Error('version conflict'); error.code = 'version_conflict'; throw error; }
    if (normalizedIds.length) { const eligible = await client.query("SELECT id FROM review WHERE id = ANY($1::bigint[]) AND status='published' AND consented_for_publication=true", [normalizedIds]); if (eligible.rowCount !== normalizedIds.length) { const error = new Error('not eligible'); error.code = 'not_eligible'; throw error; } }
    const before = await client.query('SELECT review_id FROM featured_review ORDER BY position');
    await client.query('DELETE FROM featured_review');
    for (const [position, reviewId] of normalizedIds.entries()) await client.query('INSERT INTO featured_review (review_id, position) VALUES ($1,$2)', [reviewId, position]);
    const { rows: [updated] } = await client.query('UPDATE featured_review_state SET version=version+1 WHERE id=true RETURNING version');
    await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,before_data,after_data) VALUES ($1,'review.featured_reordered','review_feature',1,$2,$3)", [actorStaffAccountId, JSON.stringify(before.rows.map((row) => row.review_id)), JSON.stringify(normalizedIds)]);
    await client.query('COMMIT'); return { version: Number(updated.version) };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
export async function getPublicReviewAttachment(client, reviewId, attachmentId) {
  const result = await client.query(
    `SELECT a.bucket, a.object_key, a.content_type
       FROM review r
       JOIN review_attachment ra ON ra.review_id = r.id
       JOIN attachment a ON a.id = ra.attachment_id
      WHERE r.id = $1 AND a.id = $2
        AND r.status = 'published' AND r.consented_for_publication = true
        AND a.deleted_at IS NULL`,
    [reviewId, attachmentId],
  );
  if (!result.rowCount) return null;
  return { bucket: result.rows[0].bucket, objectKey: result.rows[0].object_key, contentType: result.rows[0].content_type };
}
export async function upsertAdminReviewReply(client, reviewId, input, { actorStaffAccountId }) {
  if (typeof input?.body !== 'string' || !input.body.trim() || input.body.trim().length > 2000) { const error = new Error('invalid reply'); error.code = 'validation_error'; throw error; }
  await client.query("BEGIN");
  try {
    const actor = await client.query("SELECT id FROM staff_account WHERE id=$1 AND role='admin' AND is_active=true", [actorStaffAccountId]); if (!actor.rowCount) { const error = new Error('forbidden'); error.code = 'forbidden'; throw error; }
    const review = await client.query("SELECT id FROM review WHERE id=$1 FOR UPDATE", [reviewId]); if (!review.rowCount) { const error = new Error('not found'); error.code = 'not_found'; throw error; }
    const previous = await client.query("SELECT body FROM review_admin_reply WHERE review_id=$1 FOR UPDATE", [reviewId]);
    await client.query("INSERT INTO review_admin_reply (review_id,body,author_staff_account_id) VALUES ($1,$2,$3) ON CONFLICT (review_id) DO UPDATE SET body=EXCLUDED.body, author_staff_account_id=EXCLUDED.author_staff_account_id, updated_at=now()", [reviewId, input.body.trim(), actorStaffAccountId]);
    await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,before_data,after_data) VALUES ($1,'review.reply_changed','review',$2,$3,$4)", [actorStaffAccountId, reviewId, previous.rowCount ? { body: previous.rows[0].body } : null, { body: input.body.trim() }]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
}
export async function listAdminReviews(client, { status, query, minRating, maxRating, from, to } = {}) {
  if (status !== undefined && !['pending', 'published', 'blinded'].includes(status)) { const error = new Error('invalid review status'); error.code = 'validation_error'; throw error; }
  if ((minRating !== undefined && (!Number.isInteger(minRating) || minRating < 1 || minRating > 5)) || (maxRating !== undefined && (!Number.isInteger(maxRating) || maxRating < 1 || maxRating > 5)) || (minRating !== undefined && maxRating !== undefined && minRating > maxRating) || (from !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(to))) { const error = new Error('invalid review filters'); error.code = 'validation_error'; throw error; }
  const result = await client.query(
    `SELECT r.id, r.rating, r.body, r.status, r.consented_for_publication
       FROM review r JOIN booking b ON b.id=r.booking_id JOIN estimate e ON e.id=b.estimate_id
       JOIN intake i ON i.id=e.intake_id JOIN customer c ON c.id=i.customer_id
      WHERE ($1::text IS NULL OR r.status = $1)
        AND ($2::text IS NULL OR c.full_name ILIKE '%' || $2 || '%' OR c.phone ILIKE '%' || $2 || '%' OR b.id::text = $2)
        AND ($3::smallint IS NULL OR r.rating >= $3) AND ($4::smallint IS NULL OR r.rating <= $4)
        AND ($5::date IS NULL OR r.created_at >= $5::date) AND ($6::date IS NULL OR r.created_at < ($6::date + interval '1 day'))
      ORDER BY r.created_at DESC, r.id DESC`,
    [status ?? null, query?.trim() || null, minRating ?? null, maxRating ?? null, from ?? null, to ?? null],
  );
  return result.rows.map((review) => ({ id: review.id, rating: review.rating, body: review.body, status: review.status, consentedForPublication: review.consented_for_publication }));
}
export async function updateReviewStatus(client, reviewId, input, { actorStaffAccountId }) {
  if (!['published', 'blinded'].includes(input?.status) || typeof input?.reason !== 'string' || !input.reason.trim()) { const error = new Error('invalid review status'); error.code = 'validation_error'; throw error; }
  await client.query("BEGIN");
  try {
    const actor=await client.query("SELECT id FROM staff_account WHERE id=$1 AND role='admin' AND is_active=true",[actorStaffAccountId]); if(!actor.rowCount){const error=new Error('forbidden');error.code='forbidden';throw error;}
    const review=await client.query("SELECT status, consented_for_publication FROM review WHERE id=$1 FOR UPDATE",[reviewId]); if(!review.rowCount){const error=new Error('not found');error.code='not_found';throw error;}
    if(input.status==='published'&&!review.rows[0].consented_for_publication){const error=new Error('consent required');error.code='consent_required';throw error;}
    await client.query("UPDATE review SET status=$2, updated_at=now() WHERE id=$1",[reviewId,input.status]); if (input.status === 'blinded') await client.query('DELETE FROM featured_review WHERE review_id=$1',[reviewId]); await client.query("INSERT INTO audit_event (actor_staff_account_id,action,entity_type,entity_id,reason,before_data,after_data) VALUES ($1,'review.status_changed','review',$2,$3,$4,$5)",[actorStaffAccountId,reviewId,input.reason.trim(),{status:review.rows[0].status},{status:input.status}]); await client.query("COMMIT");
  } catch(error){await client.query("ROLLBACK");throw error;}
}
