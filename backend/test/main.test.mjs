import assert from "node:assert/strict";
import test from "node:test";
import { startApplication } from "../src/main.mjs";

test("starts the HTTP server after running migrations through its database pool", async () => {
  const calls = [];
  class Pool {
    async connect() {
      return { query: async (sql) => { calls.push(sql); }, release() {} };
    }
    async end() { calls.push("pool.end"); }
  }
  const app = await startApplication({
    env: { DATABASE_URL: "postgres://example.test/moving", S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving", S3_ACCESS_KEY_ID: "access", S3_SECRET_ACCESS_KEY: "secret" },
    PoolClass: Pool,
    runMigrations: async () => { calls.push("migrations"); },
    port: 0,
  });
  assert.equal(calls.includes("migrations"), true);
  assert.ok(app.port > 0);
  await app.close();
  assert.equal(calls.includes("pool.end"), true);
});
