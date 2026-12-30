import { isRecord, type ApolloHttpTransport } from "./http.js";
import type { OkResponse } from "./types.js";

export interface MessagePhoto {
  data: Uint8Array;
  contentType: string;
}

function validateSeq(value: number | string): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
    throw new Error("messageSeq must be a positive integer.");
  }
  return n;
}

function validateSeqList(seqs: number[]): number[] {
  if (!Array.isArray(seqs) || seqs.length === 0) {
    throw new Error("messages must be a non-empty array of positive integer message seqs.");
  }
  return seqs.map((s) => validateSeq(s));
}

/** GET /messages/{seq}/photo — download a chat photo attachment (image/jpeg). */
export async function getMessagePhoto(
  t: ApolloHttpTransport,
  messageSeq: number | string,
): Promise<MessagePhoto> {
  const path = "/messages/" + validateSeq(messageSeq) + "/photo";
  const res = await t.requestBinary(path);
  if (!res.data.byteLength) throw new Error("GET " + path + " returned an empty image.");
  const contentType = res.contentType.split(";")[0]!.trim().toLowerCase() || "image/jpeg";
  if (!contentType.startsWith("image/") && contentType !== "application/octet-stream") {
    throw new Error("GET " + path + " did not return an image (content type: " + contentType + ").");
  }
  return { data: res.data, contentType };
}

/**
 * POST /messages/{seq}/open — open a view-once photo attachment (one-time download).
 * Returns the raw image bytes (image/jpeg). The server marks the photo opened and rejects repeats.
 */
export async function openViewOncePhoto(
  t: ApolloHttpTransport,
  messageSeq: number | string,
): Promise<MessagePhoto> {
  const path = "/messages/" + validateSeq(messageSeq) + "/open";
  const res = await t.requestBinaryPost(path);
  if (!res.data.byteLength) throw new Error("POST " + path + " returned an empty image.");
  const contentType = res.contentType.split(";")[0]!.trim().toLowerCase() || "image/jpeg";
  if (!contentType.startsWith("image/") && contentType !== "application/octet-stream") {
    throw new Error("POST " + path + " did not return an image (content type: " + contentType + ").");
  }
  return { data: res.data, contentType };
}

/** POST /chat/delivery — acknowledge delivery for one or more message seqs. */
export async function sendDeliveryReceipts(
  t: ApolloHttpTransport,
  messageSeqs: number[],
): Promise<OkResponse> {
  const messages = validateSeqList(messageSeqs);
  const res = await t.request<unknown>({
    method: "POST",
    path: "/chat/delivery",
    body: { messages },
  });
  if (!isRecord(res.data)) throw new Error("POST /chat/delivery returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /rooms/{roomId}/viewed — send read receipts for specific message seqs in a room. */
export async function sendReadReceipts(
  t: ApolloHttpTransport,
  roomId: string,
  messageSeqs: number[],
): Promise<OkResponse> {
  if (typeof roomId !== "string" || !roomId.trim() || roomId === "." || roomId === "..") {
    throw new Error("roomId must be a valid non-empty ID.");
  }
  const messages = validateSeqList(messageSeqs);
  const path = "/rooms/" + encodeURIComponent(roomId.toLowerCase()) + "/viewed";
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: { messages },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as OkResponse;
}
