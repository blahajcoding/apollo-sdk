import crypto from "node:crypto";
import { isRecord, type ApolloHttpTransport } from "./http.js";
import type { OkResponse } from "./types.js";

export interface SendBlastOptions {
  /** Blast message text (non-empty). */
  text: string;
  /** Friend user UUIDs to receive the weekly blast (non-empty). */
  recipientIDs: string[];
  /** Optional client-generated UUID idempotency key (auto-generated if omitted). */
  id?: string;
}

export interface SendBlastResponse {
  ok: boolean;
  [key: string]: unknown;
}

export interface PhoneStatus {
  available: boolean;
  verified: boolean;
  [key: string]: unknown;
}

export interface PhoneMatchResponse {
  matches?: unknown[];
  people?: unknown[];
  [key: string]: unknown;
}

/**
 * POST /links — remove an existing friend ({ user, action: "remove" }).
 */
export async function removeFriend(
  transport: ApolloHttpTransport,
  userId: string,
): Promise<OkResponse> {
  if (!userId.trim()) {
    throw new Error("removeFriend requires a non-empty userId.");
  }
  const res = await transport.request<OkResponse>({
    method: "POST",
    path: "/links",
    body: { user: userId.toLowerCase(), action: "remove" },
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /links (remove) returned an invalid payload.");
  }
  return res.data;
}

/**
 * POST /blasts — send a weekly Blast to selected friends.
 */
export async function sendBlast(
  transport: ApolloHttpTransport,
  options: SendBlastOptions,
): Promise<SendBlastResponse> {
  const text = options.text.trim();
  if (!text) {
    throw new Error("sendBlast requires non-empty text.");
  }
  if (!Array.isArray(options.recipientIDs) || options.recipientIDs.length === 0) {
    throw new Error("sendBlast requires at least one recipientID.");
  }
  const res = await transport.request<SendBlastResponse>({
    method: "POST",
    path: "/blasts",
    body: {
      id: options.id ?? crypto.randomUUID(),
      text,
      recipientIDs: options.recipientIDs.map((id) => id.toLowerCase()),
    },
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /blasts returned an invalid payload.");
  }
  return res.data;
}

/**
 * POST /music — story music catalog actions (browse / play / fetch / start / close).
 * Returns 503 when server musicEnabled is false.
 */
export async function musicAction(
  transport: ApolloHttpTransport,
  action: "browse" | "play" | "fetch" | "start" | "close",
  clipId?: string,
): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = { action };
  if (clipId !== undefined) body.clipId = clipId;
  const res = await transport.request<Record<string, unknown>>({
    method: "POST",
    path: "/music",
    body,
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error(`POST /music (${action}) returned an invalid payload.`);
  }
  return res.data;
}

/** GET /phone — check phone verification availability and status for the current account. */
export async function getPhoneStatus(transport: ApolloHttpTransport): Promise<PhoneStatus> {
  const res = await transport.request<PhoneStatus>({
    method: "GET",
    path: "/phone",
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("GET /phone returned an invalid payload.");
  }
  return res.data;
}

/** POST /phone/start — request an SMS verification code (client-only; not exposed via MCP). */
export async function startPhoneVerification(
  transport: ApolloHttpTransport,
  number: string,
): Promise<OkResponse> {
  if (!number.trim()) {
    throw new Error("startPhoneVerification requires a non-empty phone number.");
  }
  const res = await transport.request<OkResponse>({
    method: "POST",
    path: "/phone/start",
    body: { number: number.trim() },
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /phone/start returned an invalid payload.");
  }
  return res.data;
}

/** POST /phone/check — verify an SMS code (client-only; not exposed via MCP). */
export async function checkPhoneVerification(
  transport: ApolloHttpTransport,
  number: string,
  code: string,
): Promise<OkResponse> {
  if (!number.trim() || !code.trim()) {
    throw new Error("checkPhoneVerification requires non-empty number and code.");
  }
  const res = await transport.request<OkResponse>({
    method: "POST",
    path: "/phone/check",
    body: { number: number.trim(), code: code.trim() },
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /phone/check returned an invalid payload.");
  }
  return res.data;
}

/** POST /phone/match — match up to 5,000 hashed phone numbers against Apollo users (client-only). */
export async function matchPhoneHashes(
  transport: ApolloHttpTransport,
  hashes: string[],
): Promise<PhoneMatchResponse> {
  if (!Array.isArray(hashes) || hashes.length === 0 || hashes.length > 5000) {
    throw new Error("matchPhoneHashes requires between 1 and 5000 phone hashes.");
  }
  const res = await transport.request<PhoneMatchResponse>({
    method: "POST",
    path: "/phone/match",
    body: { hashes },
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /phone/match returned an invalid payload.");
  }
  return res.data;
}

/** POST /phone/remove — remove verified phone number from contact matching (client-only). */
export async function removePhoneNumber(transport: ApolloHttpTransport): Promise<OkResponse> {
  const res = await transport.request<OkResponse>({
    method: "POST",
    path: "/phone/remove",
    body: {},
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /phone/remove returned an invalid payload.");
  }
  return res.data;
}

/** POST /logout — revoke the current session token (client-only; not exposed via MCP). */
export async function logout(transport: ApolloHttpTransport): Promise<OkResponse> {
  const res = await transport.request<OkResponse>({
    method: "POST",
    path: "/logout",
    body: {},
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("POST /logout returned an invalid payload.");
  }
  return res.data;
}

/** DELETE /me — permanently delete the authenticated account (client-only; not exposed via MCP). */
export async function deleteAccount(transport: ApolloHttpTransport): Promise<OkResponse> {
  const res = await transport.request<OkResponse>({
    method: "DELETE",
    path: "/me",
  });
  if (!res.data || !isRecord(res.data)) {
    throw new Error("DELETE /me returned an invalid payload.");
  }
  return res.data;
}
