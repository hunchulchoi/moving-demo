import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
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
