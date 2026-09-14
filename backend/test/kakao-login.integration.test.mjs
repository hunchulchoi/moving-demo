import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import test from "node:test";
import { runMigrations } from "../src/migrate.mjs";
import { createServer } from "../src/server.mjs";

const integration = process.env.RUN_DB_INTEGRATION === "1" ? test : test.skip;
const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..", ".env");
const databaseUrl = process.env.TEST_DATABASE_URL ?? (existsSync(envPath) ? readFileSync(envPath, "utf8") : "").match(/^DATABASE_URL=(.*)$/m)?.[1];

integration("creates a customer OAuth session only after a valid Kakao callback state", async (t) => {
  const schema = `kakao_test_${randomUUID().replaceAll("-", "")}`;
  const client = new pg.Client({ connectionString: databaseUrl }); await client.connect(); await client.query(`CREATE SCHEMA "${schema}"`); await client.query(`SET search_path TO "${schema}"`); await runMigrations(client);
  const server = createServer({ client, kakaoSuccessRedirectUrl: "/", kakaoOAuth: { authorizationUrl: ({ state }) => `https://kauth.example/authorize?state=${state}`, authenticate: async ({ code }) => { assert.equal(code, "code"); return { subject: "123", nickname: "고객" }; } } });
  server.listen(0, "127.0.0.1"); await once(server, "listening"); const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.close(); await once(server, "close"); await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end(); });

  const start = await fetch(`${base}/api/v1/auth/kakao`, { redirect: "manual" });
  assert.equal(start.status, 302); const state = new URL(start.headers.get("location")).searchParams.get("state"); const stateCookie = start.headers.get("set-cookie").split(";")[0];
  const invalid = await fetch(`${base}/api/v1/auth/kakao/callback?code=code&state=wrong`, { redirect: "manual", headers: { cookie: stateCookie } });
  assert.equal(invalid.headers.get("location"), "/?kakao=failed");
  const callback = await fetch(`${base}/api/v1/auth/kakao/callback?code=code&state=${state}`, { redirect: "manual", headers: { cookie: stateCookie } });
  assert.equal(callback.headers.get("location"), "/?kakao=success"); const cookies = callback.headers.getSetCookie(); const sessionCookie = cookies.find((value) => value.startsWith("customer_session=")).split(";")[0];
  const session = await fetch(`${base}/api/v1/public/auth/session`, { headers: { cookie: sessionCookie } });
  assert.deepEqual(await session.json(), { provider: "kakao", nickname: "고객", customerLinked: false });
  const { rows: [customer] } = await client.query("INSERT INTO customer (full_name, phone) VALUES ('기존 고객', '01012345678') RETURNING id");
  const link = await fetch(`${base}/api/v1/public/auth/customer-link`, { method: "POST", headers: { cookie: sessionCookie, "content-type": "application/json" }, body: JSON.stringify({ phone: "01012345678" }) });
  assert.deepEqual(await link.json(), { customerLinked: true });
  const linked = await fetch(`${base}/api/v1/public/auth/session`, { headers: { cookie: sessionCookie } });
  assert.deepEqual(await linked.json(), { provider: "kakao", nickname: "고객", customerLinked: true });
  assert.equal((await client.query("SELECT customer_id FROM customer_oauth_identity")).rows[0].customer_id, customer.id);
});
