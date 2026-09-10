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

  return {
    databaseUrl,
    s3Endpoint: env.S3_ENDPOINT,
    s3Bucket: env.S3_BUCKET,
    s3AccessKeyId,
    s3SecretAccessKey,
    s3Region: env.S3_REGION ?? env.AWS_REGION ?? "us-east-1",
    s3ForcePathStyle: (env.S3_FORCE_PATH_STYLE ?? env.AWS_S3_FORCE_PATH_STYLE ?? "true") !== "false",
  };
}
