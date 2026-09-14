import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createAttachment } from "../src/storage/attachments.mjs";
import { runMigrations } from "../src/migrate.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/)
    .find((value) => value.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "") ?? "";
}

async function withDatabase(t) {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await runMigrations(client);
  t.after(async () => {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });
  return client;
}

integration("creates attachment metadata with a server-generated opaque object key", async (t) => {
  const client = await withDatabase(t);
  const attachment = await createAttachment(client, {
    entityType: "booking",
    entityId: 42,
    purpose: "field_report",
    contentType: "image/jpeg",
    byteSize: 1024,
    checksumSha256: "a".repeat(64),
  }, { bucket: "moving-private" });

  assert.equal(attachment.bucket, "moving-private");
  assert.match(attachment.objectKey, /^attachments\/[A-Za-z0-9_-]+$/);
  assert.equal(attachment.objectKey.includes("42"), false);
  const stored = await client.query("SELECT object_key, bucket FROM attachment");
  assert.deepEqual(stored.rows, [{ object_key: attachment.objectKey, bucket: "moving-private" }]);
});

integration("allows private field attachments to be linked to an intake", async (t) => {
  const client = await withDatabase(t);
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('현장 고객', '01012121212') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'consulting', 'INT-FIELD-1', false) RETURNING id", [customer.id]);
  const attachment = await createAttachment(client, {
    entityType: "intake", entityId: intake.id, purpose: "measurement", contentType: "image/jpeg", byteSize: 2048, checksumSha256: "b".repeat(64),
  }, { bucket: "moving-private" });
  const stored = await client.query("SELECT entity_type, entity_id, purpose FROM attachment");
  assert.deepEqual(stored.rows, [{ entity_type: "intake", entity_id: intake.id, purpose: "measurement" }]);
  assert.match(attachment.objectKey, /^attachments\//);
});

integration("rejects a non-image object claimed as a customer review photo", async (t) => {
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`; const client = new pg.Client({ connectionString: databaseUrl }); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client); t.after(async () => { await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end(); });
  await assert.rejects(createAttachment(client, { entityType: 'review', entityId: 1, purpose: 'customer_review', contentType: 'application/pdf', byteSize: 1, checksumSha256: 'c'.repeat(64) }, { bucket: 'moving-private' }), (error) => error.code === 'validation_error' && error.fields.contentType === 'invalid');
});

integration("returns a conversion hint when an iPhone HEIC photo is unsupported", async (t) => {
  const client = await withDatabase(t);
  await assert.rejects(createAttachment(client, { entityType: 'review', entityId: 1, purpose: 'customer_review', contentType: 'image/heic', byteSize: 1, checksumSha256: 'd'.repeat(64) }, { bucket: 'moving-private' }), (error) => error.code === 'validation_error' && error.fields.contentType === 'convert_to_jpeg_png_or_webp');
});

integration("rejects an oversized customer review photo before issuing an upload URL", async (t) => {
  const client = await withDatabase(t);
  await assert.rejects(createAttachment(client, { entityType: 'review', entityId: 1, purpose: 'customer_review', contentType: 'image/jpeg', byteSize: 10 * 1024 * 1024 + 1, checksumSha256: 'e'.repeat(64) }, { bucket: 'moving-private' }), (error) => error.code === 'validation_error' && error.fields.byteSize === 'too_large');
});

integration("stores a constrained operational category with a field photo", async (t) => {
  const client = await withDatabase(t);
  const attachment = await createAttachment(client, { entityType: 'field_record', entityId: 1, purpose: 'field_report', contentType: 'image/jpeg', byteSize: 1, checksumSha256: 'f'.repeat(64), category: 'passage' }, { bucket: 'moving-private' });
  assert.equal(attachment.category, 'passage');
});
