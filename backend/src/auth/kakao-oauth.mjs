const authorizationEndpoint = "https://kauth.kakao.com/oauth/authorize";
const tokenEndpoint = "https://kauth.kakao.com/oauth/token";
const userEndpoint = "https://kapi.kakao.com/v2/user/me";

function oauthError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function createKakaoOAuthClient({ restApiKey, clientSecret, redirectUri, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!restApiKey || !clientSecret || !redirectUri) throw new Error("Kakao OAuth configuration is required");
  if (typeof fetchImpl !== "function") throw new Error("fetch is required for Kakao OAuth");

  return {
    authorizationUrl({ state }) {
      const url = new URL(authorizationEndpoint);
      url.search = new URLSearchParams({ response_type: "code", client_id: restApiKey, redirect_uri: redirectUri, state }).toString();
      return url.toString();
    },
    async authenticate({ code }) {
      const tokenResponse = await fetchImpl(tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: restApiKey, client_secret: clientSecret, redirect_uri: redirectUri, code }).toString(),
      });
      if (!tokenResponse.ok) throw oauthError("oauth_exchange_failed");
      const token = await tokenResponse.json();
      if (typeof token?.access_token !== "string" || !token.access_token) throw oauthError("oauth_exchange_failed");
      const userResponse = await fetchImpl(userEndpoint, { headers: { Authorization: `Bearer ${token.access_token}` } });
      if (!userResponse.ok) throw oauthError("oauth_profile_failed");
      const user = await userResponse.json();
      if (typeof user?.id !== "number" && typeof user?.id !== "string") throw oauthError("oauth_profile_failed");
      return { subject: String(user.id), nickname: typeof user?.properties?.nickname === "string" ? user.properties.nickname : null };
    },
  };
}
