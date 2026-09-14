import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { loadConfig } from "../src/config.mjs";
import { processPrivateImage } from "../src/storage/images.mjs";
import { createS3Client, deletePrivateObject, getPrivateObject, headPrivateObject, putPrivateObject } from "../src/storage/s3-client.mjs";

const integration = process.env.RUN_STORAGE_INTEGRATION === "1" ? test : test.skip;

function environment() {
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const values = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/).flatMap((line) => {
    const index = line.indexOf("=");
    return index > 0 && !line.startsWith("#") ? [[line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, "")]] : [];
  });
  return { ...process.env, ...Object.fromEntries(values) };
}

integration("stores a normalized private image and thumbnail in MinIO", async (t) => {
  const config = loadConfig(environment());
  const client = createS3Client({ endpoint: config.s3Endpoint, region: config.s3Region, forcePathStyle: config.s3ForcePathStyle, accessKeyId: config.s3AccessKeyId, secretAccessKey: config.s3SecretAccessKey });
  const originalKey = `integration-tests/${randomUUID()}/original`;
  const thumbnailKey = `integration-tests/${randomUUID()}/thumbnail`;
  t.after(async () => {
    await Promise.all([originalKey, thumbnailKey].map((objectKey) => deletePrivateObject(client, { bucket: config.s3Bucket, objectKey })));
  });
  const source = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#2878d4" } }).withMetadata({ exif: { IFD0: { Artist: "private" } } }).jpeg().toBuffer();
  await putPrivateObject(client, { bucket: config.s3Bucket, objectKey: originalKey, body: source, contentType: "image/jpeg" });
  const uploaded = await headPrivateObject(client, { bucket: config.s3Bucket, objectKey: originalKey });
  const processed = await processPrivateImage(await getPrivateObject(client, { bucket: config.s3Bucket, objectKey: originalKey }), { contentType: "image/jpeg" });
  await putPrivateObject(client, { bucket: config.s3Bucket, objectKey: originalKey, body: processed.image, contentType: "image/jpeg" });
  await putPrivateObject(client, { bucket: config.s3Bucket, objectKey: thumbnailKey, body: processed.thumbnail, contentType: "image/jpeg" });
  const [image, thumbnail] = await Promise.all([originalKey, thumbnailKey].map((objectKey) => getPrivateObject(client, { bucket: config.s3Bucket, objectKey })));

  assert.equal(uploaded.ContentType, "image/jpeg");
  assert.equal((await sharp(image).metadata()).exif, undefined);
  assert.equal((await sharp(thumbnail).metadata()).width, 480);
});
