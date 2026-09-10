import assert from "node:assert/strict";
import test from "node:test";
import { createDownloadUrl, createS3Client, createUploadUrl, deletePrivateObject, getPrivateObject, headPrivateObject, putPrivateObject } from "../src/storage/s3-client.mjs";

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

test("downloads and replaces private objects during image processing", async () => {
  const commands = []; const client = { send: async (command) => { commands.push(command.input); return commands.length === 1 ? { Body: { transformToByteArray: async () => Uint8Array.from([1, 2, 3]) } } : {}; } };
  const body = await getPrivateObject(client, { bucket: 'moving-private', objectKey: 'attachments/original' });
  await putPrivateObject(client, { bucket: 'moving-private', objectKey: 'thumbnails/1', body: Buffer.from([4]), contentType: 'image/jpeg' });
  assert.deepEqual(body, Buffer.from([1, 2, 3])); assert.deepEqual(commands, [{ Bucket: 'moving-private', Key: 'attachments/original' }, { Bucket: 'moving-private', Key: 'thumbnails/1', Body: Buffer.from([4]), ContentType: 'image/jpeg' }]);
});

test("deletes a private object by its opaque key", async () => {
  let input; await deletePrivateObject({ send: async (command) => { input = command.input; } }, { bucket: 'moving-private', objectKey: 'attachments/opaque-key' });
  assert.deepEqual(input, { Bucket: 'moving-private', Key: 'attachments/opaque-key' });
});
