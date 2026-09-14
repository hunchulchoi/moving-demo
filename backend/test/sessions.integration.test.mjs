import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { runMigrations } from "../src/migrate.mjs";
import { createSession, disableStaffAccount, findActiveSession } from "../src/auth/sessions.mjs";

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

integration("stores only a hash and returns an active staff session for its opaque token", async (t) => {
  const client = await withDatabase(t);
  const { rows: [staff] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id",
    ["admin@example.test", "hash", "admin"],
  );

  const token = await createSession(client, staff.id);
  const stored = await client.query("SELECT token_hash FROM staff_session");
  const session = await findActiveSession(client, token);

  assert.notEqual(stored.rows[0].token_hash, token);
  assert.deepEqual(session, { staffAccountId: staff.id, role: "admin" });
});

integration("rejects a token when its staff account becomes inactive", async (t) => {
  const client = await withDatabase(t);
  const { rows: [staff] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id",
    ["operator@example.test", "hash", "operator"],
  );
  const token = await createSession(client, staff.id);
  await client.query("UPDATE staff_account SET is_active = false WHERE id = $1", [staff.id]);

  assert.equal(await findActiveSession(client, token), null);
});

integration("invalidates every existing session when an account is disabled", async (t) => {
  const client = await withDatabase(t);
  const { rows: [staff] } = await client.query(
    "INSERT INTO staff_account (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id",
    ["disable@example.test", "hash", "operator"],
  );
  const token = await createSession(client, staff.id);

  await disableStaffAccount(client, staff.id);

  const sessions = await client.query("SELECT invalidated_at FROM staff_session");
  assert.notEqual(sessions.rows[0].invalidated_at, null);
  assert.equal(await findActiveSession(client, token), null);
});
