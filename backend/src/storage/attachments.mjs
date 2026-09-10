import { randomBytes } from "node:crypto";

export async function createAttachment(client, input, { bucket }) {
  const fields = {};
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!['customer_review', 'field_report', 'measurement'].includes(input?.purpose)) fields.purpose = 'invalid';
  if (typeof input?.contentType !== 'string' || !input.contentType.trim()) fields.contentType = 'required';
  if (['customer_review', 'field_report'].includes(input?.purpose) && !imageTypes.includes(input?.contentType)) fields.contentType = 'invalid';
  if (!Number.isInteger(input?.byteSize) || input.byteSize <= 0) fields.byteSize = 'invalid';
  if (input?.purpose === 'field_report' && input?.byteSize > 10 * 1024 * 1024) fields.byteSize = 'too_large';
  if (input?.description !== undefined && (typeof input.description !== 'string' || input.description.length > 1000)) fields.description = 'invalid';
  if (typeof input?.checksumSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(input.checksumSha256)) fields.checksumSha256 = 'invalid';
  if (Object.keys(fields).length) { const error = new Error('invalid attachment input'); error.code = 'validation_error'; error.fields = fields; throw error; }
  const objectKey = `attachments/${randomBytes(24).toString("base64url")}`;
  const { rows: [attachment] } = await client.query(
    `INSERT INTO attachment (
       entity_type, entity_id, purpose, bucket, object_key, content_type, byte_size, checksum_sha256, description
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT DO NOTHING
     RETURNING id, purpose, bucket, object_key, content_type, byte_size, description, created_at`,
    [
      input.entityType,
      input.entityId,
      input.purpose,
      bucket,
      objectKey,
      input.contentType,
      input.byteSize,
      input.checksumSha256,
      input.description?.trim() || null,
    ],
  );
  const stored = attachment ?? (await client.query(
    `SELECT id, purpose, bucket, object_key, content_type, byte_size, description, created_at
       FROM attachment WHERE entity_type=$1 AND entity_id=$2 AND checksum_sha256=$3 AND deleted_at IS NULL`,
    [input.entityType, input.entityId, input.checksumSha256],
  )).rows[0];
  if (!stored) throw new Error('attachment persistence failed');
  return {
    id: stored.id,
    purpose: stored.purpose,
    bucket: stored.bucket,
    objectKey: stored.object_key,
    contentType: stored.content_type,
    byteSize: stored.byte_size,
    description: stored.description,
    createdAt: stored.created_at,
  };
}

export async function confirmAttachmentUpload(client, attachmentId, { verifyUpload, downloadObject, putObject, processImage }) {
  const { rows: [attachment] } = await client.query(
    `SELECT id, object_key, content_type, byte_size, uploaded_at
       FROM attachment
      WHERE id=$1 AND deleted_at IS NULL`,
    [attachmentId],
  );
  if (!attachment) { const error = new Error('attachment not found'); error.code = 'not_found'; throw error; }
  if (attachment.uploaded_at) return;
  let object;
  try { object = await verifyUpload({ objectKey: attachment.object_key }); }
  catch { const error = new Error('upload incomplete'); error.code = 'upload_incomplete'; throw error; }
  if (Number(object?.ContentLength) !== Number(attachment.byte_size) || object?.ContentType?.split(';', 1)[0] !== attachment.content_type) {
    const error = new Error('upload incomplete'); error.code = 'upload_incomplete'; throw error;
  }
  let source;
  try { source = await downloadObject({ objectKey: attachment.object_key }); }
  catch { const error = new Error('upload incomplete'); error.code = 'upload_incomplete'; throw error; }
  const processed = await processImage(source, { contentType: attachment.content_type });
  const thumbnailObjectKey = `thumbnails/${attachment.id}`;
  await putObject({ objectKey: attachment.object_key, body: processed.image, contentType: attachment.content_type });
  await putObject({ objectKey: thumbnailObjectKey, body: processed.thumbnail, contentType: attachment.content_type });
  await client.query('UPDATE attachment SET byte_size=$2,thumbnail_object_key=$3,uploaded_at=now(),processed_at=now() WHERE id=$1 AND uploaded_at IS NULL', [attachment.id, processed.image.byteLength, thumbnailObjectKey]);
}

export function toPublicAttachment(attachment) {
  const value = {
    id: attachment.id,
    purpose: attachment.purpose,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    createdAt: attachment.created_at,
  };
  if (attachment.description !== null && attachment.description !== undefined) value.description = attachment.description;
  return value;
}
