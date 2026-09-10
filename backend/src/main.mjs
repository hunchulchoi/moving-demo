import { once } from "node:events";
import pg from "pg";
import { loadConfig } from "./config.mjs";
import { runMigrations as defaultRunMigrations } from "./migrate.mjs";
import { createServer } from "./server.mjs";
import { checkPrivateBucket, createDownloadUrl, createS3Client, createUploadUrl, deletePrivateObject, getPrivateObject, headPrivateObject, putPrivateObject } from "./storage/s3-client.mjs";
import { processPrivateImage } from "./storage/images.mjs";
import { createKakaoOAuthClient } from "./auth/kakao-oauth.mjs";
import { createKmaClient } from "./weather/kma-client.mjs";

export async function startApplication({ env = process.env, PoolClass = pg.Pool, runMigrations = defaultRunMigrations, port = Number(env.PORT || 3000) } = {}) {
  const config = loadConfig(env);
  const pool = new PoolClass({ connectionString: config.databaseUrl });
  const client = await pool.connect();
  try { await runMigrations(client); } finally { client.release(); }
  const s3Client = createS3Client({ endpoint: config.s3Endpoint, region: config.s3Region, forcePathStyle: config.s3ForcePathStyle, accessKeyId: config.s3AccessKeyId, secretAccessKey: config.s3SecretAccessKey });
  const server = createServer({ client: pool, kakaoOAuth: config.kakaoOAuth ? createKakaoOAuthClient(config.kakaoOAuth) : null, kakaoSuccessRedirectUrl: config.kakaoOAuth?.successRedirectUrl, weatherClient: config.kma ? createKmaClient(config.kma) : null, logger: { info: (entry) => process.stdout.write(`${JSON.stringify({ event: "http_request", ...entry })}\n`) }, attachmentStorage: { bucket: config.s3Bucket, checkReady: () => checkPrivateBucket(s3Client, { bucket: config.s3Bucket }), createUploadUrl: ({ objectKey, contentType }) => createUploadUrl(s3Client, { bucket: config.s3Bucket, objectKey, contentType, expiresIn: 300 }), createDownloadUrl: ({ objectKey }) => createDownloadUrl(s3Client, { bucket: config.s3Bucket, objectKey, expiresIn: 300 }), verifyUpload: ({ objectKey }) => headPrivateObject(s3Client, { bucket: config.s3Bucket, objectKey }), downloadObject: ({ objectKey }) => getPrivateObject(s3Client, { bucket: config.s3Bucket, objectKey }), putObject: ({ objectKey, body, contentType }) => putPrivateObject(s3Client, { bucket: config.s3Bucket, objectKey, body, contentType }), deleteObject: ({ objectKey }) => deletePrivateObject(s3Client, { bucket: config.s3Bucket, objectKey }), processImage: processPrivateImage } });
  server.listen(port, "0.0.0.0");
  await once(server, "listening");
  return {
    port: server.address().port,
    async close() { server.close(); await once(server, "close"); await pool.end(); },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startApplication().then(({ port }) => process.stdout.write(`listening on ${port}\n`)).catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
