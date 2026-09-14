import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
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

const input = {
  name: "홍길동",
  phone: "01012345678",
  originSummary: "서울 강남구",
  originDetail: "테헤란로 123, 101동 1001호",
  destinationSummary: "서울 마포구",
  destinationDetail: "월드컵로 45, 202동 303호",
  moveType: "household",
  moveSize: "m",
  requestedDate: null,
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
  const stored = await client.query(
    `SELECT intake_number, consent_version, consented_at, requested_date,
            origin_summary, origin_detail, destination_summary, destination_detail, move_type, move_size
       FROM intake`,
  );
  assert.match(stored.rows[0].intake_number, /^INT-\d+$/);
  assert.equal(stored.rows[0].consent_version, "2026-09-10");
  assert.notEqual(stored.rows[0].consented_at, null);
  assert.equal(stored.rows[0].requested_date, null);
  assert.equal(stored.rows[0].origin_summary, "서울 강남구");
  assert.equal(stored.rows[0].origin_detail, "테헤란로 123, 101동 1001호");
  assert.equal(stored.rows[0].destination_summary, "서울 마포구");
  assert.equal(stored.rows[0].destination_detail, "월드컵로 45, 202동 303호");
  assert.equal(stored.rows[0].move_type, "household");
  assert.equal(stored.rows[0].move_size, "m");
});

integration("rejects an intake that omits its consent version", async (t) => {
  const client = await withDatabase(t);
  await assert.rejects(
    createPublicIntake(client, { ...input, consentVersion: undefined }, { idempotencyKey: "intake-no-consent" }),
    (error) => Boolean(error.code === "validation_error" && error.fields.consentVersion),
  );
});

integration("rejects an intake with an unsupported move type", async (t) => {
  const client = await withDatabase(t);
  await assert.rejects(
    createPublicIntake(client, { ...input, moveType: "unknown" }, { idempotencyKey: "intake-invalid-type" }),
    (error) => Boolean(error.code === "validation_error" && error.fields.moveType === "invalid"),
  );
});
