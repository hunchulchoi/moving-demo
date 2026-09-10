import assert from "node:assert/strict";
import test from "node:test";
import { createDownloadUrl, createS3Client, createUploadUrl, headPrivateObject } from "../src/storage/s3-client.mjs";

test("creates a path-style PUT URL bound to the server-generated object key", async () => {
  const client = createS3Client({
    endpoint: "http://minio.test:9000",
    region: "us-east-1",
    forcePathStyle: true,
    accessKeyId: "test-access-key",
    secretAccessKey: "test-secret-key",
  });

  const uploadUrl = await createUploadUrl(client, {
    bucket: "moving-private",
    objectKey: "attachments/opaque-key",
    contentType: "image/jpeg",
    expiresIn: 60,
  });
  const url = new URL(uploadUrl);

  assert.equal(url.pathname, "/moving-private/attachments/opaque-key");
  assert.equal(url.searchParams.has("X-Amz-Signature"), true);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
});

test("creates a path-style GET URL bound to a private object key", async () => {
  const client = createS3Client({ endpoint: "http://minio.test:9000", region: "us-east-1", forcePathStyle: true, accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" });
  const downloadUrl = await createDownloadUrl(client, { bucket: "moving-private", objectKey: "attachments/opaque-key", expiresIn: 60 }); const url = new URL(downloadUrl);
  assert.equal(url.pathname, "/moving-private/attachments/opaque-key"); assert.equal(url.searchParams.has("X-Amz-Signature"), true); assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
});

test("checks a private object before marking an upload complete", async () => {
  let input; const object = await headPrivateObject({ send: async (command) => { input = command.input; return { ContentLength: 10 }; } }, { bucket: 'moving-private', objectKey: 'attachments/opaque-key' });
  assert.deepEqual(input, { Bucket: 'moving-private', Key: 'attachments/opaque-key' }); assert.equal(object.ContentLength, 10);
});
