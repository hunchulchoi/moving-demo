import sharp from "sharp";

const formats = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

function outputOptions(contentType) {
  const format = formats[contentType];
  if (!format) { const error = new Error("unsupported image"); error.code = "image_processing_failed"; throw error; }
  return format;
}

async function normalize(buffer, { contentType, width, height }) {
  const format = outputOptions(contentType);
  return sharp(buffer, { limitInputPixels: 40_000_000, failOn: "error" })
    .rotate()
    .resize({ width, height, fit: "inside", withoutEnlargement: true })
    .toFormat(format)
    .toBuffer();
}

export async function processPrivateImage(buffer, { contentType }) {
  try {
    return {
      image: await normalize(buffer, { contentType, width: 2560, height: 2560 }),
      thumbnail: await normalize(buffer, { contentType, width: 480, height: 480 }),
    };
  } catch (error) {
    if (error.code === "image_processing_failed") throw error;
    const processingError = new Error("image processing failed");
    processingError.code = "image_processing_failed";
    throw processingError;
  }
}
