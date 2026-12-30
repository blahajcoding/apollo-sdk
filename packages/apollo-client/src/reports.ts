import { isRecord, type ApolloHttpTransport } from "./http.js";
import type { OkResponse } from "./types.js";

export const REPORT_REASONS = [
  "Spam",
  "Inappropriate content",
  "Harassment",
  "Other",
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number] | (string & {});

function validateReason(reason: string): string {
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("reason must be a non-empty string.");
  }
  return reason.trim();
}

function validateId(id: string, label: string): string {
  if (typeof id !== "string" || !id.trim() || id === "." || id === "..") {
    throw new Error(label + " must be a valid non-empty ID.");
  }
  return encodeURIComponent(id.toLowerCase());
}

function validateSeq(value: number | string): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
    throw new Error("messageSeq must be a positive integer.");
  }
  return n;
}

/** POST /messages/{seq}/report — report a chat message for moderation. */
export async function reportMessage(
  t: ApolloHttpTransport,
  messageSeq: number | string,
  reason: ReportReason,
): Promise<OkResponse> {
  const path = "/messages/" + validateSeq(messageSeq) + "/report";
  const res = await t.request<unknown>({ method: "POST", path, body: { reason: validateReason(reason) } });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /stories/{storyId} — report another user's story for moderation ({ reason }). */
export async function reportStory(
  t: ApolloHttpTransport,
  storyId: string,
  reason: ReportReason,
): Promise<OkResponse> {
  const path = "/stories/" + validateId(storyId, "storyId");
  const res = await t.request<unknown>({ method: "POST", path, body: { reason: validateReason(reason) } });
  if (!isRecord(res.data)) throw new Error("POST " + path + " (report) returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /profiles/{userId}/report — report a user profile for moderation. */
export async function reportProfile(
  t: ApolloHttpTransport,
  userId: string,
  reason: ReportReason,
): Promise<OkResponse> {
  const path = "/profiles/" + validateId(userId, "userId") + "/report";
  const res = await t.request<unknown>({ method: "POST", path, body: { reason: validateReason(reason) } });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as OkResponse;
}

/** POST /events/{eventId}/report — report an event for moderation. */
export async function reportEvent(
  t: ApolloHttpTransport,
  eventId: string,
  reason: ReportReason,
): Promise<OkResponse> {
  const path = "/events/" + validateId(eventId, "eventId") + "/report";
  const res = await t.request<unknown>({ method: "POST", path, body: { reason: validateReason(reason) } });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as OkResponse;
}
