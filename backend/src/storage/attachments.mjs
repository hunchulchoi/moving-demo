export function toPublicAttachment(attachment) {
  return {
    id: attachment.id,
    purpose: attachment.purpose,
    contentType: attachment.content_type,
    byteSize: attachment.byte_size,
    createdAt: attachment.created_at,
  };
}
