import crypto from "node:crypto";
import { isRecord, type ApolloHttpTransport } from "./http.js";
import { readMp4Duration } from "./voice.js";

/** Server: "Send a video up to 60 seconds." The app says "Trim the video to a minute or less before sending." */
export const MAX_CHAT_VIDEO_DURATION_SECONDS = 60;
/** iOS rejects a prepared chat video of 8,000,001 bytes or more. The server says "Send a video up to 8 MB." */
export const MAX_CHAT_VIDEO_BYTES = 8_000_000;
/** Server: "Stories can have up to 10 seconds of video." */
export const MAX_STORY_VIDEO_DURATION_SECONDS = 10;
/** Server: "Choose a video up to 5 MB." */
export const MAX_STORY_VIDEO_BYTES = 5_000_000;

export interface VideoMessage {
  data: Uint8Array;
  contentType: string;
}

export interface SendVideoMessageOptions {
  /** Client idempotency UUID. Generated when omitted. */
  clientID?: string;
  /** JPEG preview shown before the video is opened. Required by the server, as base64 or bytes. */
  preview: Uint8Array | string;
  /** Optional caption. Sent as an empty string when omitted. */
  text?: string;
  /**
   * Not supported for chat video. The app's view-once attachment is a separate `snap` field,
   * and the server answers "Choose one attachment per message." when `snap` is combined with a video.
   */
  viewOnce?: boolean;
}

export interface SendVideoMessageResponse {
  ok: boolean;
  seq: number;
}

function buf(data: Uint8Array): Buffer {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function videoSeq(value: number | string): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
    throw new Error("messageSeq must be a positive integer message sequence number.");
  }
  return n;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

function boxes(b: Buffer, start = 0, end = b.length): Box[] {
  const out: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = b.readUInt32BE(offset);
    const type = b.toString("latin1", offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      const large = b.readBigUInt64BE(offset + 8);
      if (large > BigInt(end - offset)) break;
      size = Number(large);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    out.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return out;
}

function decodeBase64(value: string, label: string, maxBytes: number): Buffer {
  if (!value.length) throw new Error(label + " base64 must be a non-empty string.");
  if (value.length > Math.ceil(maxBytes / 3) * 4 + 4) {
    throw new Error(label + " exceeds the size limit of " + maxBytes + " bytes.");
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(label + " must be valid base64.");
  }
  const data = Buffer.from(value, "base64");
  if (data.length > maxBytes) throw new Error(label + " exceeds the size limit of " + maxBytes + " bytes.");
  return data;
}

export function isJpeg(data: Uint8Array): boolean {
  const b = buf(data);
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/** True for a finalized (non-fragmented) MP4 whose video sample entry is H.264 (avc1 or avc3). */
export function isFinalizedH264Mp4(data: Uint8Array): boolean {
  const b = buf(data);
  if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  const top = boxes(b);
  if (top.some((x) => x.type === "moof")) return false;
  const moov = top.find((x) => x.type === "moov");
  if (!moov) return false;
  let h264 = false;
  let hevc = false;
  for (const trak of boxes(b, moov.start, moov.end).filter((x) => x.type === "trak")) {
    const mdia = boxes(b, trak.start, trak.end).find((x) => x.type === "mdia");
    if (!mdia) continue;
    const minf = boxes(b, mdia.start, mdia.end).find((x) => x.type === "minf");
    if (!minf) continue;
    const stbl = boxes(b, minf.start, minf.end).find((x) => x.type === "stbl");
    if (!stbl) continue;
    const stsd = boxes(b, stbl.start, stbl.end).find((x) => x.type === "stsd");
    if (!stsd) continue;
    for (const entry of boxes(b, stsd.start + 8, stsd.end)) {
      if (entry.type === "avc1" || entry.type === "avc3") h264 = true;
      if (entry.type === "hvc1" || entry.type === "hev1") hevc = true;
    }
  }
  return h264 && !hevc;
}

export function validateVideoPreview(preview: Uint8Array | string): Buffer {
  if (!(preview instanceof Uint8Array) && typeof preview !== "string") {
    throw new Error("Video preview must be JPEG bytes or a base64 string.");
  }
  const data = typeof preview === "string" ? decodeBase64(preview, "Video preview", 8_000_000) : buf(preview);
  if (!isJpeg(data)) throw new Error("Video preview must be a JPEG image.");
  return data;
}

export function validateVideoFile(
  video: Uint8Array | string,
  limits: { maxBytes: number; maxSeconds: number; label: string },
): Buffer {
  if (!(video instanceof Uint8Array) && typeof video !== "string") {
    throw new Error(limits.label + " must be bytes or a base64 string.");
  }
  const data = typeof video === "string" ? decodeBase64(video, limits.label, limits.maxBytes) : buf(video);
  if (data.length > limits.maxBytes) {
    throw new Error(limits.label + " exceeds the size limit of " + limits.maxBytes + " bytes.");
  }
  if (!isFinalizedH264Mp4(data)) {
    throw new Error(limits.label + " must be a finalized H.264 MP4 video.");
  }
  const duration = readMp4Duration(data);
  if (duration !== undefined && duration > limits.maxSeconds + 0.5) {
    throw new Error(limits.label + " is " + duration.toFixed(1) + " seconds; the maximum is " + limits.maxSeconds + " seconds.");
  }
  return data;
}

/** GET /messages/{seq}/video — download a chat video (video/mp4). */
export async function getVideoMessage(t: ApolloHttpTransport, messageSeq: number | string): Promise<VideoMessage> {
  const seq = videoSeq(messageSeq);
  const path = "/messages/" + seq + "/video";
  const res = await t.requestBinary(path);
  if (!res.data.byteLength) throw new Error("GET " + path + " returned empty video.");
  const contentType = res.contentType.split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
  if (!contentType.startsWith("video/") && contentType !== "application/octet-stream") {
    throw new Error("GET " + path + " did not return video (content type: " + contentType + ").");
  }
  return { data: res.data, contentType };
}

/**
 * POST /rooms/{roomId}/video — send a finalized H.264 MP4 with a JPEG preview.
 * Body: { video, photo, text, clientID, autoRead: false, requestReceipts: true }.
 */
export async function sendVideoMessage(
  t: ApolloHttpTransport,
  roomId: string,
  video: Uint8Array | string,
  options: SendVideoMessageOptions,
): Promise<SendVideoMessageResponse> {
  if (typeof roomId !== "string" || !roomId.trim() || roomId === "." || roomId === "..") {
    throw new Error("roomId must be a non-empty ID.");
  }
  if (!options || options.preview === undefined) {
    throw new Error("sendVideoMessage requires a JPEG preview.");
  }
  if (options.viewOnce) {
    throw new Error("View-once is not supported for chat videos.");
  }
  if (options.clientID !== undefined && (typeof options.clientID !== "string" || !options.clientID.trim())) {
    throw new Error("clientID must be a non-empty UUID.");
  }
  if (options.text !== undefined && typeof options.text !== "string") {
    throw new Error("text must be a string.");
  }
  const data = validateVideoFile(video, {
    maxBytes: MAX_CHAT_VIDEO_BYTES,
    maxSeconds: MAX_CHAT_VIDEO_DURATION_SECONDS,
    label: "Chat video",
  });
  const preview = validateVideoPreview(options.preview);
  const path = "/rooms/" + encodeURIComponent(roomId.toLowerCase()) + "/video";
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: {
      video: data.toString("base64"),
      photo: preview.toString("base64"),
      text: options.text ?? "",
      clientID: options.clientID ?? crypto.randomUUID(),
      autoRead: false,
      requestReceipts: true,
    },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as unknown as SendVideoMessageResponse;
}
