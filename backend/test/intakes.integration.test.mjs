import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPublicIntake } from "../src/intakes.mjs";
import { runMigrations } from "../src/migrate.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = readFileSync(envPath, "utf8").split(/\r?\n/)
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

const input = {
  name: "홍길동",
  phone: "01012345678",
  originSummary: "서울 강남구",
  destinationSummary: "서울 마포구",
  requestedDate: "2026-10-01",
  consentVersion: "2026-09-10",
};

integration("reuses an idempotent public intake response without exposing contact details", async (t) => {
  const client = await withDatabase(t);
  const first = await createPublicIntake(client, input, { idempotencyKey: "intake-1" });
  const second = await createPublicIntake(client, input, { idempotencyKey: "intake-1" });

  assert.deepEqual(second, first);
  assert.equal(first.status, "received");
  assert.match(first.intakeId, /^intake_\d+$/);
  assert.equal(JSON.stringify(first).includes("01012345678"), false);
  assert.equal(JSON.stringify(first).includes("홍길동"), false);
  const counts = await client.query("SELECT (SELECT count(*) FROM customer) AS customers, (SELECT count(*) FROM intake) AS intakes");
  assert.deepEqual(counts.rows, [{ customers: "1", intakes: "1" }]);
  const stored = await client.query("SELECT intake_number, consent_version, consented_at FROM intake");
  assert.match(stored.rows[0].intake_number, /^INT-\d+$/);
  assert.equal(stored.rows[0].consent_version, "2026-09-10");
  assert.notEqual(stored.rows[0].consented_at, null);
});

integration("rejects an intake that omits its consent version", async (t) => {
  const client = await withDatabase(t);
  await assert.rejects(
    createPublicIntake(client, { ...input, consentVersion: undefined }, { idempotencyKey: "intake-no-consent" }),
    (error) => Boolean(error.code === "validation_error" && error.fields.consentVersion),
  );
});
