import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createEstimateVersion, createBookingFromEstimate } from "../src/estimates.mjs";
import { listEstimateVersions } from "../src/estimates.mjs";
import { runMigrations } from "../src/migrate.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
const line = existsSync(envPath)
  ? readFileSync(envPath, "utf8").split(/\r?\n/).find((value) => value.startsWith("DATABASE_URL="))
  : null;
const databaseUrl = process.env.TEST_DATABASE_URL || line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "");

integration("preserves estimate versions and prevents duplicate bookings", async (t) => {
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client);
  t.after(async () => { await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end(); });
  const { rows: [staff] } = await client.query("INSERT INTO staff_account (email, password_hash, role) VALUES ('estimate@example.test', 'hash', 'operator') RETURNING id");
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('견적 고객', '01077778888') RETURNING id");
  const { rows: [intake] } = await client.query("INSERT INTO intake (customer_id, status, intake_number, is_demo) VALUES ($1, 'estimate_proposed', 'INT-EST-1', false) RETURNING id", [customer.id]);
  const first = await createEstimateVersion(client, intake.id, { amountKrw: 100000, workConditions: { boxes: 10 }, isMock: false, status: "draft" }, { actorStaffAccountId: staff.id });
  const confirmed = await createEstimateVersion(client, intake.id, { amountKrw: 120000, workConditions: { boxes: 12 }, isMock: false, status: "accepted" }, { actorStaffAccountId: staff.id });
  const booking = await createBookingFromEstimate(client, confirmed.id, { startsAt: "2026-10-01T09:00:00+09:00", endsAt: "2026-10-01T12:00:00+09:00" }, { actorStaffAccountId: staff.id });
  await assert.rejects(createBookingFromEstimate(client, confirmed.id, { startsAt: "2026-10-01T09:00:00+09:00", endsAt: "2026-10-01T12:00:00+09:00" }, { actorStaffAccountId: staff.id }), (error) => error.code === "booking_exists");
  const versions = await listEstimateVersions(client, intake.id);
  const intakeStatus = await client.query("SELECT status FROM intake WHERE id = $1", [intake.id]);
  assert.deepEqual([first.version, confirmed.version, booking.status], [1, 2, "scheduled"]);
  assert.deepEqual(versions.map((estimate) => estimate.version), [2, 1]);
  assert.equal(intakeStatus.rows[0].status, "booking_pending");
});
