import { randomBytes } from "node:crypto";

export async function createAttachment(client, input, { bucket }) {
  const objectKey = `attachments/${randomBytes(24).toString("base64url")}`;
  const { rows: [attachment] } = await client.query(
    `INSERT INTO attachment (
       entity_type, entity_id, purpose, bucket, object_key, content_type, byte_size, checksum_sha256
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, purpose, bucket, object_key, content_type, byte_size, created_at`,
    [
      input.entityType,
      input.entityId,
      input.purpose,
      bucket,
      objectKey,
      input.contentType,
      input.byteSize,
      input.checksumSha256,
    ],
  );
  return {
    id: attachment.id,
    purpose: attachment.purpose,
    bucket: attachment.bucket,
    objectKey: attachment.object_key,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    createdAt: attachment.created_at,
  };
}

export function toPublicAttachment(attachment) {
  return {
    id: attachment.id,
    purpose: attachment.purpose,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    createdAt: attachment.created_at,
  };
}
