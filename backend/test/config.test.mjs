import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.mjs";

test("uses TEST_DATABASE_URL instead of DATABASE_URL for test configuration", () => {
  const config = loadConfig({
    TEST_DATABASE_URL: "postgres://test.example/moving_test",
    DATABASE_URL: "postgres://production.example/moving",
    S3_ENDPOINT: "http://minio.test:9000",
    S3_BUCKET: "moving-test",
  });

  assert.equal(config.databaseUrl, "postgres://test.example/moving_test");
});

test("rejects a configuration without a database URL", () => {
  assert.throws(
    () => loadConfig({ S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving-test" }),
    /database URL is required/,
  );
});

test("rejects a configuration without required MinIO storage settings", () => {
  assert.throws(
    () => loadConfig({ TEST_DATABASE_URL: "postgres://test.example/moving_test" }),
    /S3 endpoint and bucket are required/,
  );
});
