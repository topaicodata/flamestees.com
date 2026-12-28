import { randomBytes } from "node:crypto";
import { fail, text } from "./validation.js";
export const MAX_BYTES = 1_500_000;
const DIM = 2400;
function jpegSize(b) {
  if (
    b.length < 20 ||
    b[0] !== 255 ||
    b[1] !== 216 ||
    b.at(-2) !== 255 ||
    b.at(-1) !== 217
  )
    return null;
  let p = 2;
  while (p + 4 < b.length) {
    if (b[p++] !== 255) return null;
    while (b[p] === 255) p++;
    const m = b[p++];
    if (m === 0xda || m === 0xd9) return null;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue;
    if (p + 2 > b.length) return null;
    const n = b.readUInt16BE(p);
    if (n < 2 || p + n > b.length) return null;
    if (
      [
        0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
        0xcf,
      ].includes(m) &&
      n >= 8
    )
      return [b.readUInt16BE(p + 5), b.readUInt16BE(p + 3)];
    p += n;
  }
  return null;
}
function pngSize(b) {
  if (
    b.length < 45 ||
    !b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    b.readUInt32BE(8) !== 13 ||
    b.toString("ascii", 12, 16) !== "IHDR"
  )
    return null;
  let p = 8,
    hasData = false;
  while (p + 12 <= b.length) {
    const n = b.readUInt32BE(p),
      type = b.toString("ascii", p + 4, p + 8);
    if (n > b.length - p - 12) return null;
    if (type === "acTL") return null; // only still images
    if (type === "IDAT") hasData = true;
    p += 12 + n;
    if (type === "IEND")
      return n === 0 && p === b.length && hasData
        ? [b.readUInt32BE(16), b.readUInt32BE(20)]
        : null;
  }
  return null;
}
function webpSize(b) {
  if (
    b.length < 30 ||
    b.toString("ascii", 0, 4) !== "RIFF" ||
    b.toString("ascii", 8, 12) !== "WEBP" ||
    b.readUInt32LE(4) + 8 !== b.length
  )
    return null;
  let p = 12,
    size = null,
    hasImage = false;
  while (p + 8 <= b.length) {
    const type = b.toString("ascii", p, p + 4),
      n = b.readUInt32LE(p + 4),
      s = p + 8;
    if (s + n + (n % 2) > b.length) return null;
    if (type === "ANIM" || type === "ANMF") return null;
    if (type === "VP8X" && n === 10) {
      if (b[s] & 2) return null;
      size = [1 + b.readUIntLE(s + 4, 3), 1 + b.readUIntLE(s + 7, 3)];
    }
    if (
      type === "VP8 " &&
      n >= 10 &&
      b[s + 3] === 0x9d &&
      b[s + 4] === 1 &&
      b[s + 5] === 0x2a
    ) {
      hasImage = true;
      size ??= [b.readUInt16LE(s + 6) & 0x3fff, b.readUInt16LE(s + 8) & 0x3fff];
    }
    if (type === "VP8L" && n >= 5 && b[s] === 0x2f) {
      hasImage = true;
      const bits = b.readUInt32LE(s + 1);
      size ??= [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
    }
    p = s + n + (n % 2);
  }
  return p === b.length && hasImage ? size : null;
}
export function validateUpload(data, mime, name) {
  const decoders = {
    "image/png": pngSize,
    "image/jpeg": jpegSize,
    "image/webp": webpSize,
  };
  if (!Object.hasOwn(decoders, mime))
    fail("Only JPEG, PNG and WebP images are accepted.", 415);
  if (!Buffer.isBuffer(data) || !data.length || data.length > MAX_BYTES)
    fail("Image must be smaller than 1.5 MB.", 413);
  const dimensions = decoders[mime](data);
  if (
    !dimensions ||
    dimensions.some((x) => !Number.isInteger(x) || x < 1 || x > DIM)
  )
    fail("Invalid image or dimension above 2400 pixels.");
  const clean = text(name, "image name", 120);
  if (/[\/\\]/.test(clean)) fail("Use a simple image name.");
  return {
    _id: randomBytes(16).toString("hex"),
    name: clean,
    mime,
    size: data.length,
    width: dimensions[0],
    height: dimensions[1],
    data,
  };
}
export function sendImage(res, asset) {
  if (!asset) return res.status(404).json({ error: "Image not found." });
  res
    .set("Cache-Control", "no-store")
    .type(asset.mime)
    .set("X-Content-Type-Options", "nosniff");
  // Mongoose Buffer is a Node buffer; lean BSON Binary is handled defensively.
  const data = Buffer.isBuffer(asset.data) ? asset.data : asset.data?.buffer;
  if (!Buffer.isBuffer(data))
    return res.status(404).json({ error: "Image not found." });
  res.send(data);
}
