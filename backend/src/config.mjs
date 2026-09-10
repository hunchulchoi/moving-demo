export function loadConfig(env) {
  const databaseUrl = env.TEST_DATABASE_URL ?? env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("database URL is required");
  }

  if (!env.S3_ENDPOINT || !env.S3_BUCKET) {
    throw new Error("S3 endpoint and bucket are required");
  }

  return {
    databaseUrl,
    s3Endpoint: env.S3_ENDPOINT,
    s3Bucket: env.S3_BUCKET,
  };
}
