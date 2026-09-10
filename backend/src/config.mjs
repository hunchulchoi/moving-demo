export function loadConfig(env) {
  const databaseUrl = env.TEST_DATABASE_URL ?? env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("database URL is required");
  }

  if (!env.S3_ENDPOINT || !env.S3_BUCKET) {
    throw new Error("S3 endpoint and bucket are required");
  }
  const s3AccessKeyId = env.S3_ACCESS_KEY_ID ?? env.AWS_ACCESS_KEY_ID;
  const s3SecretAccessKey = env.S3_SECRET_ACCESS_KEY ?? env.AWS_SECRET_ACCESS_KEY;
  if (!s3AccessKeyId || !s3SecretAccessKey) {
    throw new Error("S3 credentials are required");
  }

  const kakaoValues = [env.KAKAO_REST_API_KEY, env.KAKAO_CLIENT_SECRET, env.KAKAO_REDIRECT_URI];
  if (kakaoValues.some(Boolean) && kakaoValues.some((value) => !value)) {
    throw new Error("Kakao OAuth configuration is incomplete");
  }
  const kmaValues = [env.KMA_SERVICE_KEY, env.KMA_FORECAST_URL, env.KMA_WARNING_URL];
  if (kmaValues.some(Boolean) && kmaValues.some((value) => !value)) {
    throw new Error("KMA API configuration is incomplete");
  }

  return {
    databaseUrl,
    s3Endpoint: env.S3_ENDPOINT,
    s3Bucket: env.S3_BUCKET,
    s3AccessKeyId,
    s3SecretAccessKey,
    s3Region: env.S3_REGION ?? env.AWS_REGION ?? "us-east-1",
    s3ForcePathStyle: (env.S3_FORCE_PATH_STYLE ?? env.AWS_S3_FORCE_PATH_STYLE ?? "true") !== "false",
    kakaoOAuth: kakaoValues.every(Boolean) ? {
      restApiKey: env.KAKAO_REST_API_KEY,
      clientSecret: env.KAKAO_CLIENT_SECRET,
      redirectUri: env.KAKAO_REDIRECT_URI,
      successRedirectUrl: env.KAKAO_SUCCESS_REDIRECT_URL ?? "/",
    } : null,
    kma: kmaValues.every(Boolean) ? { serviceKey: env.KMA_SERVICE_KEY, forecastUrl: env.KMA_FORECAST_URL, warningUrl: env.KMA_WARNING_URL } : null,
  };
}
