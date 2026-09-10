import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.mjs";

test("uses TEST_DATABASE_URL instead of DATABASE_URL for test configuration", () => {
  const config = loadConfig({
    TEST_DATABASE_URL: "postgres://test.example/moving_test",
    DATABASE_URL: "postgres://production.example/moving",
    S3_ENDPOINT: "http://minio.test:9000",
    S3_BUCKET: "moving-test",
    S3_ACCESS_KEY_ID: "access",
    S3_SECRET_ACCESS_KEY: "secret",
  });

  assert.equal(config.databaseUrl, "postgres://test.example/moving_test");
  assert.equal(config.s3AccessKeyId, "access");
});

test("rejects a configuration without S3 signing credentials", () => {
  assert.throws(
    () => loadConfig({ TEST_DATABASE_URL: "postgres://test.example/moving_test", S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving-test" }),
    /S3 credentials are required/,
  );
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

test("enables Kakao OAuth only when all server credentials are configured", () => {
  const config = loadConfig({ TEST_DATABASE_URL: "postgres://test.example/moving_test", S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving-test", S3_ACCESS_KEY_ID: "access", S3_SECRET_ACCESS_KEY: "secret", KAKAO_REST_API_KEY: "key", KAKAO_CLIENT_SECRET: "client-secret", KAKAO_REDIRECT_URI: "http://localhost:3000/api/v1/auth/kakao/callback" });
  assert.deepEqual(config.kakaoOAuth, { restApiKey: "key", clientSecret: "client-secret", redirectUri: "http://localhost:3000/api/v1/auth/kakao/callback", successRedirectUrl: "/" });
  assert.throws(() => loadConfig({ TEST_DATABASE_URL: "postgres://test.example/moving_test", S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving-test", S3_ACCESS_KEY_ID: "access", S3_SECRET_ACCESS_KEY: "secret", KAKAO_REST_API_KEY: "key" }), /Kakao OAuth configuration is incomplete/);
});

test("requires all KMA endpoint settings when weather integration is enabled", () => {
  const base = { TEST_DATABASE_URL: "postgres://test.example/moving_test", S3_ENDPOINT: "http://minio.test:9000", S3_BUCKET: "moving-test", S3_ACCESS_KEY_ID: "access", S3_SECRET_ACCESS_KEY: "secret" };
  assert.deepEqual(loadConfig({ ...base, KMA_SERVICE_KEY: "key", KMA_FORECAST_URL: "https://example.test/forecast", KMA_WARNING_URL: "https://example.test/warnings" }).kma, { serviceKey: "key", forecastUrl: "https://example.test/forecast", warningUrl: "https://example.test/warnings" });
  assert.throws(() => loadConfig({ ...base, KMA_SERVICE_KEY: "key" }), /KMA API configuration is incomplete/);
});
