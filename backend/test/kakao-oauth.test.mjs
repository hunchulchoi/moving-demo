import assert from "node:assert/strict";
import test from "node:test";
import { createKakaoOAuthClient } from "../src/auth/kakao-oauth.mjs";

test("creates a Kakao authorization URL with the configured callback and CSRF state", () => {
  const kakao = createKakaoOAuthClient({ restApiKey: "rest-key", clientSecret: "secret", redirectUri: "http://localhost:3000/api/v1/auth/kakao/callback" });
  const url = new URL(kakao.authorizationUrl({ state: "state-value" }));
  assert.equal(url.origin, "https://kauth.kakao.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.deepEqual(Object.fromEntries(url.searchParams), { response_type: "code", client_id: "rest-key", redirect_uri: "http://localhost:3000/api/v1/auth/kakao/callback", state: "state-value" });
});

test("exchanges an authorization code and resolves the Kakao subject without exposing tokens", async () => {
  const requests = [];
  const kakao = createKakaoOAuthClient({ restApiKey: "rest-key", clientSecret: "secret", redirectUri: "http://localhost:3000/api/v1/auth/kakao/callback", fetch: async (url, options) => {
    requests.push({ url, options });
    if (url === "https://kauth.kakao.com/oauth/token") return new Response(JSON.stringify({ access_token: "access", refresh_token: "refresh" }), { status: 200 });
    return new Response(JSON.stringify({ id: 12345, properties: { nickname: "이사 고객" } }), { status: 200 });
  } });
  assert.deepEqual(await kakao.authenticate({ code: "code-value" }), { subject: "12345", nickname: "이사 고객" });
  assert.equal(requests[0].url, "https://kauth.kakao.com/oauth/token");
  assert.equal(new URLSearchParams(requests[0].options.body).get("client_secret"), "secret");
  assert.equal(requests[1].options.headers.Authorization, "Bearer access");
});

test("fails without calling the user endpoint when Kakao rejects the token exchange", async () => {
  const kakao = createKakaoOAuthClient({ restApiKey: "rest-key", clientSecret: "secret", redirectUri: "http://localhost:3000/api/v1/auth/kakao/callback", fetch: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) });
  await assert.rejects(kakao.authenticate({ code: "expired" }), (error) => error.code === "oauth_exchange_failed");
});
