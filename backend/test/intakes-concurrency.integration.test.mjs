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

integration("returns one result when concurrent requests reuse the same idempotency key", async (t) => {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const setup = new pg.Client({ connectionString: databaseUrl });
  await setup.connect();
  await setup.query(`CREATE SCHEMA "${schema}"`);
  await setup.query(`SET search_path TO "${schema}"`);
  await runMigrations(setup);
  const first = new pg.Client({ connectionString: databaseUrl });
  const second = new pg.Client({ connectionString: databaseUrl });
  await Promise.all([first.connect(), second.connect()]);
  await Promise.all([
    first.query(`SET search_path TO "${schema}"`),
    second.query(`SET search_path TO "${schema}"`),
  ]);
  t.after(async () => {
    await Promise.all([first.end(), second.end()]);
    await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await setup.end();
  });

  const input = {
    name: "홍길동",
    phone: "01012345678",
    originSummary: "서울 강남구",
    originDetail: "테헤란로 123",
    destinationSummary: "서울 마포구",
    destinationDetail: "월드컵로 45",
    moveType: "household",
    moveSize: "m",
    requestedDate: "2026-10-01",
    consentVersion: "2026-09-10",
  };
  const [a, b] = await Promise.all([
    createPublicIntake(first, input, { idempotencyKey: "concurrent-intake" }),
    createPublicIntake(second, input, { idempotencyKey: "concurrent-intake" }),
  ]);

  assert.deepEqual(a, b);
  const count = await setup.query("SELECT count(*)::integer AS count FROM intake");
  assert.equal(count.rows[0].count, 1);
});
