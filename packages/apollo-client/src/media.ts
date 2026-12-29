import type { StoryMedia } from "./types.js";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

function detect(data: Uint8Array): string | null {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (b.length >= 6 && ["GIF87a", "GIF89a"].includes(b.toString("ascii", 0, 6))) return "image/gif";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp") {
    const brand = b.toString("ascii", 8, 12);
    if (brand === "qt  ") return "video/quicktime";
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) return "image/heic";
    if (brand === "mif1" || brand === "msf1") return "image/heif";
    if (brand === "avif" || brand === "avis") return "image/avif";
    return "video/mp4";
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  return null;
}

export function toStoryMedia(data: Uint8Array, header: string): StoryMedia {
  if (data.byteLength === 0) throw new Error("Apollo returned empty story media.");
  let contentType = header.split(";")[0]!.trim().toLowerCase();
  if (!contentType || contentType === "application/octet-stream" || contentType === "binary/octet-stream") {
    contentType = detect(data) ?? "application/octet-stream";
  }
  if (contentType === "image/jpg") contentType = "image/jpeg";
  if (!contentType.startsWith("image/") && !contentType.startsWith("video/") && contentType !== "application/octet-stream") {
    throw new Error("Apollo did not return story media (content type: " + contentType + ").");
  }
  const extension = Object.prototype.hasOwnProperty.call(EXTENSIONS, contentType)
    ? EXTENSIONS[contentType]!
    : "bin";
  return { data, contentType, extension };
}
