import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runMigrations } from "../src/migrate.mjs";
import { createServer } from "../src/server.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const databaseUrl = readDatabaseUrl();

function readDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
  const line = existsSync(envPath) ? readFileSync(envPath, "utf8") : "".split(/\r?\n/)
    .find((value) => value.startsWith("DATABASE_URL="));
  return line?.slice("DATABASE_URL=".length).replace(/^"|"$/g, "") ?? "";
}

async function withServer(t) {
  assert.ok(databaseUrl, "DATABASE_URL or TEST_DATABASE_URL is required");
  const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await runMigrations(client);
  const server = createServer({ client });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await once(server, "close");
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

integration("creates a public intake through the HTTP API without returning contact data", async (t) => {
  const base = await withServer(t);
  const response = await fetch(`${base}/api/v1/public/intakes`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "public-intake-1" },
    body: JSON.stringify({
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
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.status, "received");
  assert.equal(JSON.stringify(body).includes("01012345678"), false);
});

integration("returns a field-level 422 response when consent is missing", async (t) => {
  const base = await withServer(t);
  const response = await fetch(`${base}/api/v1/public/intakes`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "public-intake-no-consent" },
    body: JSON.stringify({
      name: "홍길동",
      phone: "01012345678",
      originSummary: "서울 강남구",
      originDetail: "테헤란로 123",
      destinationSummary: "서울 마포구",
      destinationDetail: "월드컵로 45",
      moveType: "household",
      moveSize: "m",
      requestedDate: "2026-10-01",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 422);
  assert.equal(body.error.code, "validation_error");
  assert.equal(body.error.fields.consentVersion, "required");
});

integration("returns 409 when an idempotency key is reused for different intake input", async (t) => {
  const base = await withServer(t);
  const headers = { "content-type": "application/json", "idempotency-key": "public-intake-conflict" };
  const first = await fetch(`${base}/api/v1/public/intakes`, {
    method: "POST",
    headers,
    body: JSON.stringify({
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
    }),
  });
  const second = await fetch(`${base}/api/v1/public/intakes`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "홍길동",
      phone: "01012345678",
      originSummary: "서울 강남구",
      originDetail: "테헤란로 123",
      destinationSummary: "서울 서초구",
      destinationDetail: "반포대로 12",
      moveType: "household",
      moveSize: "m",
      requestedDate: "2026-10-01",
      consentVersion: "2026-09-10",
    }),
  });
  const body = await second.json();

  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
  assert.equal(body.error.code, "idempotency_conflict");
});
