import crypto from "node:crypto";
import { ApolloApiError, isRecord, type ApolloHttpTransport } from "./http.js";

/** iOS stops recording voice notes after 60 seconds. */
export const MAX_VOICE_DURATION_SECONDS = 60;
/** SDK upload cap. iOS limits duration; no byte limit was found in the decompiled app. */
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;

export interface VoiceMessage {
  data: Uint8Array;
  contentType: string;
}

export interface SendVoiceMessageOptions {
  /** Client idempotency UUID. Generated when omitted. */
  clientID?: string;
}

export interface SendVoiceMessageResponse {
  ok: boolean;
  seq: number;
}

function buf(data: Uint8Array): Buffer {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function voiceSeq(value: number | string): number {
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

/** True when the bytes begin with a complete MP4/M4A file-type box. */
export function isMp4Audio(data: Uint8Array): boolean {
  const b = buf(data);
  if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
  const size = b.readUInt32BE(0);
  if (size < 16 || size > b.length || size % 4 !== 0) return false;
  const brand = b.toString("latin1", 8, 12);
  return !["heic", "heix", "hevc", "hevx", "mif1", "msf1", "avif", "avis"].includes(brand);
}

/** Read the movie duration from an MP4/M4A container, if present. */
export function readMp4Duration(data: Uint8Array): number | undefined {
  const b = buf(data);
  const moov = boxes(b).find((x) => x.type === "moov");
  if (!moov) return undefined;
  const mvhd = boxes(b, moov.start, moov.end).find((x) => x.type === "mvhd");
  if (!mvhd || mvhd.end - mvhd.start < 20) return undefined;
  const version = b[mvhd.start];
  let timescale: number;
  let duration: number;
  if (version === 0) {
    timescale = b.readUInt32BE(mvhd.start + 12);
    duration = b.readUInt32BE(mvhd.start + 16);
    if (duration === 0xffffffff) return undefined;
  } else if (version === 1 && mvhd.end - mvhd.start >= 32) {
    timescale = b.readUInt32BE(mvhd.start + 20);
    duration = Number(b.readBigUInt64BE(mvhd.start + 24));
  } else {
    return undefined;
  }
  if (!timescale || !duration) return undefined;
  return duration / timescale;
}

export function decodeAudioBase64(value: string, maxBytes = MAX_VOICE_BYTES): Buffer {
  if (typeof value !== "string" || !value.length) throw new Error("Audio base64 must be a non-empty string.");
  if (value.length > Math.ceil(maxBytes / 3) * 4) {
    throw new Error("Audio exceeds the size limit of " + maxBytes + " bytes.");
  }
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    throw new Error("Audio must be valid base64.");
  }
  const data = Buffer.from(value, "base64");
  if (data.length > maxBytes) throw new Error("Audio exceeds the size limit of " + maxBytes + " bytes.");
  return data;
}

export function validateVoiceAudio(audio: Uint8Array | string): Buffer {
  if (!(audio instanceof Uint8Array) && typeof audio !== "string") {
    throw new Error("Voice audio must be bytes or a base64 string.");
  }
  const data = typeof audio === "string" ? decodeAudioBase64(audio) : buf(audio);
  if (data.length > MAX_VOICE_BYTES) {
    throw new Error("Voice audio exceeds the size limit of " + MAX_VOICE_BYTES + " bytes (2 MiB).");
  }
  if (!isMp4Audio(data)) throw new Error("Voice audio must be MP4 or M4A (missing or invalid ftyp box).");
  const duration = readMp4Duration(data);
  // Allow a small amount of encoder padding around a 60-second recording.
  if (duration !== undefined && duration > MAX_VOICE_DURATION_SECONDS + 0.5) {
    throw new Error("Voice audio is " + duration.toFixed(1) + " seconds; the maximum is 60 seconds.");
  }
  return data;
}

/** GET /messages/{seq}/voice — download a voice message (audio/mp4). */
export async function getVoiceMessage(t: ApolloHttpTransport, messageSeq: number | string): Promise<VoiceMessage> {
  const seq = voiceSeq(messageSeq);
  const path = "/messages/" + seq + "/voice";
  const res = await t.requestBinary(path);
  if (!res.data.byteLength) throw new Error("GET " + path + " returned empty audio.");
  const contentType = res.contentType.split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
  if (!contentType.startsWith("audio/") && contentType !== "application/octet-stream" && contentType !== "video/mp4") {
    throw new Error("GET " + path + " did not return audio (content type: " + contentType + ").");
  }
  return { data: res.data, contentType };
}

/** POST /rooms/{roomId} — send base64 M4A/MP4 audio. The server determines the duration. */
export async function sendVoiceMessage(
  t: ApolloHttpTransport,
  roomId: string,
  audio: Uint8Array | string,
  options: SendVoiceMessageOptions = {},
): Promise<SendVoiceMessageResponse> {
  if (typeof roomId !== "string" || !roomId.trim() || roomId === "." || roomId === "..") {
    throw new Error("roomId must be a non-empty ID.");
  }
  if (options.clientID !== undefined && (typeof options.clientID !== "string" || !options.clientID.trim())) {
    throw new Error("clientID must be a non-empty UUID.");
  }
  const data = validateVoiceAudio(audio);
  const path = "/rooms/" + encodeURIComponent(roomId.toLowerCase());
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: {
      autoRead: false,
      voice: data.toString("base64"),
      text: "",
      clientID: options.clientID ?? crypto.randomUUID(),
      requestReceipts: true,
    },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as unknown as SendVoiceMessageResponse;
}

/** Find a voice message's server-reported duration in /state, then in room history. */
export async function getVoiceMessageDuration(
  t: ApolloHttpTransport,
  messageSeq: number | string,
  roomId?: string,
): Promise<number | undefined> {
  const seq = voiceSeq(messageSeq);
  if (roomId !== undefined && (typeof roomId !== "string" || !roomId.trim() || roomId === "." || roomId === "..")) {
    throw new Error("roomId must be a non-empty ID.");
  }
  const selected = roomId?.toLowerCase();
  const state = await t.request<unknown>({
    method: "GET",
    path: "/state",
    ...(selected ? { headers: { "X-Huddle-Room": selected } } : {}),
  });
  const rooms =
    isRecord(state.data) && Array.isArray(state.data.rooms)
      ? state.data.rooms.filter(isRecord).filter((r) => !selected || (typeof r.id === "string" && r.id.toLowerCase() === selected))
      : [];
  const find = (messages: unknown) =>
    Array.isArray(messages) ? messages.find((m): m is Record<string, unknown> => isRecord(m) && m.seq === seq) : undefined;
  let found: Record<string, unknown> | undefined;
  for (const room of rooms) {
    found = find(room.messages);
    if (found) break;
  }
  if (!found) {
    const ids = selected ? [selected] : rooms.map((r) => r.id).filter((id): id is string => typeof id === "string");
    for (const id of ids) {
      try {
        const history = await t.request<unknown>({
          method: "POST",
          path: "/rooms/" + encodeURIComponent(id.toLowerCase()) + "/history",
          body: { before: seq + 1 },
        });
        if (isRecord(history.data)) found = find(history.data.messages);
      } catch (err) {
        if (!selected && err instanceof ApolloApiError && (err.status === 403 || err.status === 404)) continue;
        throw err;
      }
      if (found) break;
    }
  }
  return found && typeof found.voiceDuration === "number" ? found.voiceDuration : undefined;
}
