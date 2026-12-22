import { AuthError } from "../auth/security.js";

/** Recognize supported containers, independent of client MIME/filename claims.
 * Actual codec decoding belongs to the browser; damaged audio reports a local error. */
export function audioMime(bytes: Buffer): "audio/mpeg" | "audio/wav" {
  if (
    bytes.length >= 44 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE"
  )
    return "audio/wav";
  if (
    bytes.length >= 10 &&
    bytes.toString("ascii", 0, 3) === "ID3" &&
    bytes.readUInt8(3) >= 2 &&
    bytes.readUInt8(3) <= 4
  )
    return "audio/mpeg";
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    (bytes.readUInt8(1) & 0xe6) === 0xe2 &&
    (bytes.readUInt8(2) & 0xf0) !== 0 &&
    (bytes.readUInt8(2) & 0xf0) !== 0xf0 &&
    (bytes.readUInt8(2) & 0x0c) !== 0x0c
  )
    return "audio/mpeg";
  throw new AuthError(400, "AUDIO_INVALID_FILE");
}

/** Single byte ranges, including Safari's initial probe and suffix ranges. */
export function audioRange(header: string | undefined, size: number) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start > end ||
    start >= size
  )
    return null;
  return { start, end, partial: true };
}
