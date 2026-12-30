import crypto from "node:crypto";
import { isRecord, type ApolloHttpTransport } from "./http.js";

/**
 * Story replies, message editing, typing, chat activity, and story detail/view.
 *
 * Routes:
 * - POST /rooms/{roomId}/story        { text, clientID, storyReply, requestReceipts, autoRead } -> { ok, seq }
 * - POST /messages/{seq}/edit         { text } -> (see SHAPES.md)
 * - POST /rooms/{roomId}/typing       { active, nonce, after? } -> { ok }
 * - GET  /rooms/{roomId}/activity     -> { latest, typing, revision, pulse, seq, statuses }
 * - POST /stories/{storyId}/detail    { message? } -> { story }
 * - POST /stories/{storyId}/view      {} -> { ok, viewCount }
 */

export interface SendResult {
  ok: boolean;
  seq: number;
  [key: string]: unknown;
}

export interface ReplyToStoryOptions {
  /** Reply text. */
  text: string;
  /** Client idempotency UUID. Generated when omitted. */
  clientID?: string;
  /** Default true, matching the iOS capture. */
  requestReceipts?: boolean;
  /** Default false, matching the iOS capture. */
  autoRead?: boolean;
}

export interface SetTypingOptions {
  /** true while typing, false when typing stops. */
  active: boolean;
  /** Client nonce. Generated when omitted. Reuse the same nonce for start and stop. */
  nonce?: string;
  /** Latest seq seen in the room. The iOS app sends it when active is true. */
  after?: number;
}

export interface SetTypingResult {
  ok: boolean;
  nonce: string;
  [key: string]: unknown;
}

export interface ChatActivity {
  latest?: number;
  seq?: number;
  /** Map of typing users, keyed by user id. Empty object when nobody is typing. */
  typing?: Record<string, unknown>;
  revision?: number;
  pulse?: number;
  statuses?: Record<string, number>;
  [key: string]: unknown;
}

export interface StoryDetailOptions {
  /** Seq of the chat message whose storyCard points at the story. The iOS app sends it when opening a story card from chat. */
  message?: number;
}

export interface StoryDetailResponse {
  story: Record<string, unknown>;
  [key: string]: unknown;
}

export interface StoryViewResponse {
  ok: boolean;
  viewCount?: number;
  [key: string]: unknown;
}

function validId(value: string, name: string): string {
  if (typeof value !== "string" || !value.trim() || value === "." || value === "..") {
    throw new Error(name + " must be a non-empty ID.");
  }
  return value.toLowerCase();
}

function validSeq(value: number | string, name: string): string {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= 0) {
    throw new Error(name + " must be a positive integer message sequence number.");
  }
  return String(n);
}

async function postRecord(t: ApolloHttpTransport, path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await t.request<unknown>({ method: "POST", path, body });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data;
}

/**
 * POST /rooms/{roomId}/story — reply to a story. The reply lands in the chat as a message
 * whose storyCard is { kind: "reply", id: <storyId>, ... }.
 */
export async function replyToStory(
  t: ApolloHttpTransport,
  roomId: string,
  storyId: string,
  options: ReplyToStoryOptions,
): Promise<SendResult> {
  if (!options || typeof options.text !== "string" || !options.text.trim()) {
    throw new Error("replyToStory requires non-empty text.");
  }
  const path = "/rooms/" + encodeURIComponent(validId(roomId, "roomId")) + "/story";
  const body = {
    text: options.text,
    clientID: options.clientID ?? crypto.randomUUID(),
    storyReply: validId(storyId, "storyId"),
    requestReceipts: options.requestReceipts ?? true,
    autoRead: options.autoRead ?? false,
  };
  return (await postRecord(t, path, body)) as SendResult;
}

/** POST /messages/{seq}/edit { text } — replace the text of a message you sent. */
export async function editMessage(
  t: ApolloHttpTransport,
  messageSeq: number | string,
  text: string,
): Promise<Record<string, unknown>> {
  if (typeof text !== "string" || !text.trim()) throw new Error("editMessage requires non-empty text.");
  const path = "/messages/" + validSeq(messageSeq, "messageSeq") + "/edit";
  return postRecord(t, path, { text });
}

/** POST /rooms/{roomId}/typing { active, nonce, after? } — show or hide the typing indicator. */
export async function setTyping(
  t: ApolloHttpTransport,
  roomId: string,
  options: SetTypingOptions,
): Promise<SetTypingResult> {
  if (!options || typeof options.active !== "boolean") throw new Error("setTyping requires { active: boolean }.");
  const nonce = options.nonce ?? crypto.randomUUID().toUpperCase();
  if (typeof nonce !== "string" || !nonce) throw new Error("nonce must be a non-empty string.");
  const body: Record<string, unknown> = { active: options.active, nonce };
  if (options.after !== undefined) {
    if (!Number.isSafeInteger(options.after) || options.after < 0) throw new Error("after must be a non-negative integer seq.");
    body.after = options.after;
  }
  const path = "/rooms/" + encodeURIComponent(validId(roomId, "roomId")) + "/typing";
  const data = await postRecord(t, path, body);
  return { ...(data as { ok: boolean }), nonce };
}

/** GET /rooms/{roomId}/activity — latest seq, typing users, and delivery statuses. */
export async function getChatActivity(t: ApolloHttpTransport, roomId: string): Promise<ChatActivity> {
  const path = "/rooms/" + encodeURIComponent(validId(roomId, "roomId")) + "/activity";
  const res = await t.request<unknown>({ method: "GET", path });
  if (!isRecord(res.data)) throw new Error("GET " + path + " returned an invalid payload.");
  return res.data as ChatActivity;
}

/** POST /stories/{storyId}/detail — story metadata, including for text stories whose GET /stories/{id} image is unavailable. */
export async function getStoryDetail(
  t: ApolloHttpTransport,
  storyId: string,
  options: StoryDetailOptions = {},
): Promise<StoryDetailResponse> {
  const body: Record<string, unknown> = {};
  if (options.message !== undefined) {
    if (!Number.isSafeInteger(options.message) || options.message <= 0) throw new Error("message must be a positive integer seq.");
    body.message = options.message;
  }
  const path = "/stories/" + encodeURIComponent(validId(storyId, "storyId")) + "/detail";
  const data = await postRecord(t, path, body);
  if (!isRecord(data.story)) throw new Error("POST " + path + " returned an invalid payload.");
  return data as StoryDetailResponse;
}

/** POST /stories/{storyId}/view {} — mark a story as viewed. */
export async function markStoryViewed(t: ApolloHttpTransport, storyId: string): Promise<StoryViewResponse> {
  const path = "/stories/" + encodeURIComponent(validId(storyId, "storyId")) + "/view";
  return (await postRecord(t, path, {})) as StoryViewResponse;
}
