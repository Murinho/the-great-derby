import sharp from "sharp";
import { PhotoCrop } from "@derby/contracts/auth";
import { AuthError } from "../auth/security.js";
export const MAX_PHOTO_BYTES = 5_242_880;
export const MAX_PHOTO_PIXELS = 24_000_000;
sharp.cache(false);
sharp.concurrency(1);
// Do not queue unbounded decoded images in this small single-process application.
let active = 0;
export async function processPhoto(input: Buffer, crop: unknown) {
  if (input.length > MAX_PHOTO_BYTES)
    throw new AuthError(413, "PAYLOAD_TOO_LARGE");
  const parsed = PhotoCrop.safeParse(crop);
  if (!parsed.success) throw new AuthError(400, "PHOTO_INVALID_CROP");
  if (active >= 1) throw new AuthError(429, "RATE_LIMITED", 2);
  active++;
  try {
    const options = {
      limitInputPixels: MAX_PHOTO_PIXELS,
      failOn: "warning" as const,
    };
    // libvips decodes only the first APNG frame; reject its animation control chunk.
    if (
      input
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      for (let offset = 8; offset + 12 <= input.length; ) {
        const length = input.readUInt32BE(offset);
        if (input.toString("ascii", offset + 4, offset + 8) === "acTL")
          throw new AuthError(400, "PHOTO_INVALID_IMAGE");
        offset += length + 12;
      }
    }
    const meta = await sharp(input, options).metadata();
    if (
      !["jpeg", "png", "webp"].includes(meta.format) ||
      (meta.pages ?? 1) !== 1
    )
      throw new AuthError(400, "PHOTO_INVALID_IMAGE");
    const { width, height } = meta.autoOrient;
    const { x, y, size } = parsed.data;
    if (x + size > width || y + size > height)
      throw new AuthError(400, "PHOTO_INVALID_CROP");
    // Normalize orientation to raw pixels first so extraction always uses oriented coordinates.
    const oriented = await sharp(input, options)
      .autoOrient()
      .timeout({ seconds: 10 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    return await sharp(oriented.data, { raw: oriented.info })
      .extract({ left: x, top: y, width: size, height: size })
      .resize({ width: 1024, height: 1024, withoutEnlargement: true })
      .flatten({ background: "#f4eedf" })
      .toColourspace("srgb")
      .jpeg({ quality: 85 })
      .timeout({ seconds: 10 })
      .toBuffer();
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw new AuthError(400, "PHOTO_INVALID_IMAGE");
  } finally {
    active--;
  }
}
