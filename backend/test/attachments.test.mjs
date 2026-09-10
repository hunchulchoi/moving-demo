import assert from "node:assert/strict";
import test from "node:test";
import { toPublicAttachment } from "../src/storage/attachments.mjs";

test("omits storage keys and owner identifiers from public attachment metadata", () => {
  const result = toPublicAttachment({
    id: 42,
    entity_type: "review",
    entity_id: 7,
    purpose: "customer_review",
    bucket: "moving-private",
    object_key: "review/7/secret-random-object.jpg",
    content_type: "image/jpeg",
    byte_size: 1024,
    checksum_sha256: "private-checksum",
    created_at: "2026-09-10T00:00:00.000Z",
  });

  assert.deepEqual(result, {
    id: 42,
    purpose: "customer_review",
    contentType: "image/jpeg",
    byteSize: 1024,
    createdAt: "2026-09-10T00:00:00.000Z",
  });
});
