import { crc32 } from "node:zlib";
import sharp from "sharp";
import { expect, test } from "vitest";
import {
  processPhoto,
  MAX_PHOTO_BYTES,
} from "../apps/server/src/participants/photo-processing.js";
import { initials } from "../apps/web/src/lib/initials.js";
async function image(format: "png" | "jpeg" | "webp" = "png") {
  return sharp({
    create: {
      width: 40,
      height: 20,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha: 0.5 },
    },
  })
    [format]()
    .toBuffer();
}
test("initials use current Unicode names and a stable missing-name fallback", () => {
  expect(initials("  María   del Río ")).toBe("MR");
  expect(initials("Érika")).toBe("É");
  expect(initials(null)).toBe("");
  expect(initials("  --  ")).toBe("");
});
test.each(["png", "jpeg", "webp"] as const)(
  "normalizes %s to square metadata-free JPEG without upscaling",
  async (format) => {
    const output = await processPhoto(await image(format), {
      x: 10,
      y: 0,
      size: 20,
    });
    const m = await sharp(output).metadata();
    expect(m.format).toBe("jpeg");
    expect(m.width).toBe(20);
    expect(m.height).toBe(20);
    expect(m.hasAlpha).toBe(false);
    expect(m.exif).toBeUndefined();
    expect(m.icc).toBeUndefined();
  },
);
test("orients before cropping and removes EXIF", async () => {
  const input = await sharp({
    create: { width: 40, height: 20, channels: 3, background: "red" },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 20, height: 20, channels: 3, background: "blue" },
        })
          .png()
          .toBuffer(),
        left: 20,
        top: 0,
      },
    ])
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const output = await processPhoto(input, { x: 0, y: 20, size: 20 });
  expect((await sharp(output).metadata()).orientation).toBeUndefined();
  const pixel = await sharp(output)
    .extract({ left: 10, top: 10, width: 1, height: 1 })
    .raw()
    .toBuffer();
  expect(pixel[2]).toBeGreaterThan(240);
  expect(pixel[0]).toBeLessThan(20);
  await expect(
    processPhoto(input, { x: 20, y: 0, size: 20 }),
  ).rejects.toMatchObject({ code: "PHOTO_INVALID_CROP" });
});
test("rejects corrupt, SVG, GIF, oversized, nonfinite and out-of-bounds crops", async () => {
  for (const input of [
    Buffer.from("bad"),
    Buffer.from('<svg width="10" height="10"></svg>'),
    await sharp(await image())
      .gif()
      .toBuffer(),
  ])
    await expect(
      processPhoto(input, { x: 0, y: 0, size: 10 }),
    ).rejects.toMatchObject({ code: "PHOTO_INVALID_IMAGE" });
  await expect(
    processPhoto(Buffer.alloc(MAX_PHOTO_BYTES + 1), { x: 0, y: 0, size: 10 }),
  ).rejects.toMatchObject({ status: 413 });
  for (const crop of [
    { x: NaN, y: 0, size: 10 },
    { x: -1, y: 0, size: 10 },
    { x: 0, y: 0, size: 41 },
    { x: 0, y: 0, size: 0 },
    { x: 0.1, y: 0, size: 10 },
  ])
    await expect(processPhoto(await image(), crop)).rejects.toMatchObject({
      code: "PHOTO_INVALID_CROP",
    });
});
test("rejects decompression-sized inputs and animation", async () => {
  const bomb = await sharp({
    create: { width: 5000, height: 5000, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  await expect(
    processPhoto(bomb, { x: 0, y: 0, size: 10 }),
  ).rejects.toMatchObject({ code: "PHOTO_INVALID_IMAGE" });
  const red = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const blue = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  const animated = await sharp([red, blue], { join: { animated: true } })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
  expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
  await expect(
    processPhoto(animated, { x: 0, y: 0, size: 10 }),
  ).rejects.toMatchObject({ code: "PHOTO_INVALID_IMAGE" });
});

test("large valid square is reduced to 1024, transparent pixels flatten on cream", async () => {
  const input = await sharp({
    create: {
      width: 1600,
      height: 1200,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  const output = await processPhoto(input, { x: 200, y: 0, size: 1200 });
  const m = await sharp(output).metadata();
  expect(m.width).toBe(1024);
  expect(m.height).toBe(1024);
  const pixel = await sharp(output).raw().toBuffer();
  expect(pixel[0]).toBeGreaterThan(240);
  expect(pixel[1]).toBeGreaterThan(230);
  expect(pixel[2]).toBeGreaterThan(215);
});

test("rejects valid APNG rather than silently accepting the first frame", async () => {
  const png = async (background: string) =>
    sharp({ create: { width: 10, height: 10, channels: 4, background } })
      .png()
      .toBuffer();
  const red = await png("red"),
    blue = await png("blue");
  const chunks = (bytes: Buffer) => {
    const out: { type: string; data: Buffer }[] = [];
    for (let n = 8; n + 12 <= bytes.length; ) {
      const size = bytes.readUInt32BE(n);
      out.push({
        type: bytes.toString("ascii", n + 4, n + 8),
        data: bytes.subarray(n + 8, n + 8 + size),
      });
      n += size + 12;
    }
    return out;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]),
      head = Buffer.alloc(4),
      tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const ctl = Buffer.alloc(8);
  ctl.writeUInt32BE(2);
  const frame = (seq: number) => {
    const data = Buffer.alloc(26);
    data.writeUInt32BE(seq);
    data.writeUInt32BE(10, 4);
    data.writeUInt32BE(10, 8);
    data.writeUInt16BE(1, 20);
    data.writeUInt16BE(10, 22);
    return chunk("fcTL", data);
  };
  const reds = chunks(red),
    blues = chunks(blue),
    seq = Buffer.alloc(4);
  seq.writeUInt32BE(2);
  const animated = Buffer.concat([
    red.subarray(0, 8),
    ...reds.filter((c) => c.type === "IHDR").map((c) => chunk(c.type, c.data)),
    chunk("acTL", ctl),
    frame(0),
    ...reds.filter((c) => c.type === "IDAT").map((c) => chunk(c.type, c.data)),
    frame(1),
    chunk(
      "fdAT",
      Buffer.concat([
        seq,
        ...blues.filter((c) => c.type === "IDAT").map((c) => c.data),
      ]),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  // Sharp can decode this PNG as a static image; the explicit acTL guard rejects it.
  expect((await sharp(animated).metadata()).format).toBe("png");
  await expect(
    processPhoto(animated, { x: 0, y: 0, size: 10 }),
  ).rejects.toMatchObject({ code: "PHOTO_INVALID_IMAGE" });
});
