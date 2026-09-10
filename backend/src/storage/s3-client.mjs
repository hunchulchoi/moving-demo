import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export function createS3Client({ endpoint, region, forcePathStyle, accessKeyId, secretAccessKey }) {
  return new S3Client({
    endpoint,
    region,
    forcePathStyle,
    credentials: { accessKeyId, secretAccessKey },
  });
}

export function createUploadUrl(client, { bucket, objectKey, contentType, expiresIn }) {
  return getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: bucket, Key: objectKey, ContentType: contentType }),
    { expiresIn },
  );
}

export function createDownloadUrl(client, { bucket, objectKey, expiresIn }) {
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: objectKey }), { expiresIn });
}

export function headPrivateObject(client, { bucket, objectKey }) { return client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey })); }

export function checkPrivateBucket(client, { bucket }) { return client.send(new HeadBucketCommand({ Bucket: bucket })); }

export async function getPrivateObject(client, { bucket, objectKey }) {
  const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
  if (!Body) throw new Error("object body missing");
  if (typeof Body.transformToByteArray === "function") return Buffer.from(await Body.transformToByteArray());
  const chunks = [];
  for await (const chunk of Body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export function putPrivateObject(client, { bucket, objectKey, body, contentType }) {
  return client.send(new PutObjectCommand({ Bucket: bucket, Key: objectKey, Body: body, ContentType: contentType }));
}

export function deletePrivateObject(client, { bucket, objectKey }) {
  return client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
}
