import { isRecord, type ApolloHttpTransport } from "./http.js";

/**
 * Conversation controls for chat rooms (direct and group).
 *
 * Routes, confirmed against the live API on 2026-12-30:
 * - POST /rooms/{roomId}/pin            { pinned: boolean }        -> { pins: [{ room, priority }] }
 * - POST /rooms/{roomId}/notifications { until: number }           -> { ok: true, mutedUntil: number }
 * - POST /rooms/{roomId}/unread        { through, marker }         -> { ok: true }
 * - POST /rooms/{roomId}               { action: "read", through, reminder? } -> { ok: true }
 * - POST /rooms/{roomId}               { action: "clear", through? } -> { ok: true }
 * - POST /blocks                       { user, blocked: boolean }
 */

export interface ChatPin {
  room: string;
  /** Server-assigned pin order. Observed equal to the room's revision right after pinning. */
  priority: number;
}

export interface ChatPinsResponse {
  /** All of the caller's pinned rooms after the change. */
  pins: ChatPin[];
  [key: string]: unknown;
}

export interface ChatMuteResponse {
  ok: boolean;
  /** -1 = muted until turned back on, 0 = not muted, otherwise Unix seconds when the mute ends. */
  mutedUntil: number;
  [key: string]: unknown;
}

export interface ChatOkResponse {
  ok: boolean;
  [key: string]: unknown;
}

export interface MarkChatUnreadOptions {
  /** Sequence number of a message still visible in the room (for example the latest message's seq). */
  through: number;
  /**
   * Client-generated UUID that the server stores as rooms[].reminder.
   * Generated when omitted. Pass it back to markChatRead to clear the manual unread mark.
   */
  marker?: string;
}

export interface MarkChatUnreadResult extends ChatOkResponse {
  /** The marker that was sent. It appears as rooms[].reminder while the manual unread mark is active. */
  marker: string;
}

export interface MarkChatReadOptions {
  /** Sequence number to mark read through, usually the latest message's seq. */
  through: number;
  /**
   * The rooms[].reminder value, when the room was marked unread manually.
   * Without the matching reminder, a manual unread mark stays in place.
   */
  reminder?: string;
}

export type ChatMuteUntil = "forever" | number;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validId(value: string, name: string): string {
  if (typeof value !== "string" || !value.trim() || value === "." || value === "..") {
    throw new Error(name + " must be a non-empty ID.");
  }
  return value.toLowerCase();
}

function roomPath(roomId: string, suffix?: string): string {
  const base = "/rooms/" + encodeURIComponent(validId(roomId, "roomId"));
  return suffix ? base + "/" + suffix : base;
}

function validSeq(value: number, name = "through"): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(name + " must be a non-negative integer message sequence number.");
  return value;
}

async function postRecord(t: ApolloHttpTransport, path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await t.request<unknown>({ method: "POST", path, body });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data;
}

export async function setPinned(t: ApolloHttpTransport, roomId: string, pinned: boolean): Promise<ChatPinsResponse> {
  if (typeof pinned !== "boolean") throw new Error("pinned must be a boolean.");
  const path = roomPath(roomId, "pin");
  const data = await postRecord(t, path, { pinned });
  if (!Array.isArray(data.pins)) throw new Error("POST " + path + " returned an invalid payload.");
  return data as ChatPinsResponse;
}

/**
 * until: "forever" (or -1) mutes until unmuted, 0 unmutes, a positive integer is the Unix time in seconds when the mute ends.
 */
export async function setMuted(t: ApolloHttpTransport, roomId: string, until: ChatMuteUntil): Promise<ChatMuteResponse> {
  const value = until === "forever" ? -1 : until;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < -1) {
    throw new Error('until must be "forever", -1, 0, or a Unix time in seconds.');
  }
  const path = roomPath(roomId, "notifications");
  const data = await postRecord(t, path, { until: value });
  if (typeof data.mutedUntil !== "number") throw new Error("POST " + path + " returned an invalid payload.");
  return data as ChatMuteResponse;
}

export async function markUnread(
  t: ApolloHttpTransport,
  roomId: string,
  options: MarkChatUnreadOptions,
): Promise<MarkChatUnreadResult> {
  if (!options || typeof options !== "object") throw new Error("markChatUnread requires { through }.");
  const through = validSeq(options.through);
  let marker = options.marker;
  if (marker === undefined) marker = crypto.randomUUID().toUpperCase();
  if (typeof marker !== "string" || !UUID.test(marker)) throw new Error("marker must be a UUID.");
  const path = roomPath(roomId, "unread");
  const data = await postRecord(t, path, { through, marker });
  return { ...(data as ChatOkResponse), marker };
}

export async function markRead(
  t: ApolloHttpTransport,
  roomId: string,
  options: MarkChatReadOptions,
): Promise<ChatOkResponse> {
  if (!options || typeof options !== "object") throw new Error("markChatRead requires { through }.");
  const body: Record<string, unknown> = { action: "read", through: validSeq(options.through) };
  if (options.reminder !== undefined) {
    if (typeof options.reminder !== "string" || !options.reminder) throw new Error("reminder must be a non-empty string.");
    body.reminder = options.reminder;
  }
  return (await postRecord(t, roomPath(roomId), body)) as ChatOkResponse;
}

/**
 * Clears the chat history for the caller only.
 * through: clear messages up to this seq. When omitted the SDK sends no through, and the server
 * clears every currently visible message.
 */
export async function clearChat(t: ApolloHttpTransport, roomId: string, through?: number): Promise<ChatOkResponse> {
  const body: Record<string, unknown> = { action: "clear" };
  if (through !== undefined) body.through = validSeq(through);
  return (await postRecord(t, roomPath(roomId), body)) as ChatOkResponse;
}

export async function setBlocked(t: ApolloHttpTransport, userId: string, blocked: boolean): Promise<Record<string, unknown>> {
  if (typeof blocked !== "boolean") throw new Error("blocked must be a boolean.");
  return postRecord(t, "/blocks", { user: validId(userId, "userId"), blocked });
}
