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
  return {
    id: attachment.id,
    purpose: attachment.purpose,
    bucket: attachment.bucket,
    objectKey: attachment.object_key,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    description: attachment.description,
    createdAt: attachment.created_at,
  };
}

export function toPublicAttachment(attachment) {
  return {
    id: attachment.id,
    purpose: attachment.purpose,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    description: attachment.description ?? null,
    createdAt: attachment.created_at,
  };
}
