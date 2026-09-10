CREATE UNIQUE INDEX attachment_live_entity_checksum_unique
  ON attachment (entity_type, entity_id, checksum_sha256)
  WHERE deleted_at IS NULL;
