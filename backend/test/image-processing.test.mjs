import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { processPrivateImage } from "../src/storage/images.mjs";

test("normalizes a private image, removes EXIF metadata, and creates a thumbnail", async () => {
  const source = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#2878d4" } })
    .withMetadata({ exif: { IFD0: { Artist: "field staff" } } })
    .jpeg()
    .toBuffer();
  assert.ok((await sharp(source).metadata()).exif);

  const processed = await processPrivateImage(source, { contentType: "image/jpeg" });
  const image = await sharp(processed.image).metadata();
  const thumbnail = await sharp(processed.thumbnail).metadata();

  assert.equal(image.format, "jpeg");
  assert.equal(image.width, 2560);
  assert.equal(image.height, 1280);
  assert.equal(image.exif, undefined);
  assert.equal(thumbnail.format, "jpeg");
  assert.equal(thumbnail.width, 480);
  assert.equal(thumbnail.height, 240);
  assert.equal(thumbnail.exif, undefined);
});
