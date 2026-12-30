import crypto from "node:crypto";
import { ApolloApiError, isRecord, type ApolloHttpTransport } from "./http.js";

/**
 * Story replies, message editing, typing, chat activity, and story detail/view.
 *
 * Routes:
 * - POST /rooms/{roomId}/story        { text, clientID, storyReply, requestReceipts, autoRead } -> { ok, seq }
 * - POST /rooms/{roomId}              { text, clientID, noteReply, requestReceipts, autoRead } -> { ok, seq }
 * - POST /messages/{seq}/edit         { clientID, revision, text } -> { ok, seq, revision, replayed }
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

export type ReplyToNoteOptions = ReplyToStoryOptions;

/**
 * POST /rooms/{roomId} — reply to a note in the chat with its owner.
 * The received message has noteReply { id: <noteId> }.
 */
export async function replyToNote(
  t: ApolloHttpTransport,
  roomId: string,
  noteId: string,
  options: ReplyToNoteOptions,
): Promise<SendResult> {
  if (!options || typeof options.text !== "string" || !options.text.trim()) {
    throw new Error("replyToNote requires non-empty text.");
  }
  const path = "/rooms/" + encodeURIComponent(validId(roomId, "roomId"));
  const body = {
    text: options.text,
    clientID: options.clientID ?? crypto.randomUUID(),
    noteReply: validId(noteId, "noteId"),
    requestReceipts: options.requestReceipts ?? true,
    autoRead: options.autoRead ?? false,
  };
  return (await postRecord(t, path, body)) as SendResult;
}

export interface EditMessageOptions {
  /** Current edit revision of the message: 0 if it has never been edited. Looked up from /state or room history when omitted. */
  revision?: number;
  /** Idempotency UUID. A fresh UUID is generated for each edit. To retry an edit, pass the same clientID (and revision). */
  clientID?: string;
  /** Optional room containing the message, used only to look up its current revision. */
  roomId?: string;
}

export interface EditMessageResponse {
  ok: boolean;
  seq: number;
  revision: number;
  replayed: boolean;
}

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function findMessage(messages: unknown, seq: number): Record<string, unknown> | undefined {
  if (!Array.isArray(messages)) return undefined;
  return messages.find((m): m is Record<string, unknown> => isRecord(m) && Number(m.seq) === seq);
}

interface RevisionLookup {
  revision: number;
  source: string;
}

async function lookupRevision(t: ApolloHttpTransport, seq: number, roomId?: string): Promise<RevisionLookup> {
  const state = await t.request<unknown>({
    method: "GET",
    path: "/state",
    ...(roomId ? { headers: { "X-Huddle-Room": roomId } } : {}),
  });
  const rooms = isRecord(state.data) && Array.isArray(state.data.rooms) ? state.data.rooms.filter(isRecord) : [];
  const candidates = roomId
    ? rooms.filter((r) => typeof r.id === "string" && r.id.toLowerCase() === roomId)
    : rooms;

  let found: Record<string, unknown> | undefined;
  let source = "";
  for (const room of candidates) {
    found = findMessage(room.messages, seq);
    if (found) {
      source = "GET /state";
      break;
    }
  }

  // Older messages may no longer be included in /state. History returns messages before the given seq.
  if (!found) {
    const historyRooms = roomId
      ? [roomId]
      : candidates
          .filter((r) => typeof r.id === "string" && r.hasEarlier !== false)
          .map((r) => String(r.id));
    for (const id of historyRooms) {
      let history;
      try {
        history = await t.request<unknown>({
          method: "POST",
          path: "/rooms/" + encodeURIComponent(id.toLowerCase()) + "/history",
          body: { before: seq + 1 },
        });
      } catch (err) {
        if (!roomId && err instanceof ApolloApiError && (err.status === 403 || err.status === 404)) continue;
        throw err;
      }
      if (isRecord(history.data)) found = findMessage(history.data.messages, seq);
      if (found) {
        source = "room history";
        break;
      }
    }
  }

  if (found) {
    // Edited messages expose editCount, which equals the revision returned by the last edit.
    // Only message-level fields are used: room.revision and history.revision count changes to the whole room.
    if (isRevision(found.editCount)) return { revision: found.editCount, source: source + " (editCount)" };
    if (isRevision(found.revision)) return { revision: found.revision, source: source + " (revision)" };
    return { revision: 0, source: "default 0, because the message has no edit revision in " + source };
  }
  return { revision: 0, source: "default 0, because the message was not found in /state or room history" };
}

/** POST /messages/{seq}/edit { clientID, revision, text } — replace the text of a message you sent. */
export async function editMessage(
  t: ApolloHttpTransport,
  messageSeq: number | string,
  text: string,
  options: EditMessageOptions = {},
): Promise<EditMessageResponse> {
  if (typeof text !== "string" || !text.trim()) throw new Error("editMessage requires non-empty text.");
  const seq = validSeq(messageSeq, "messageSeq");
  if (options.revision !== undefined && !isRevision(options.revision)) {
    throw new Error("revision must be a non-negative integer (0 for an unedited message).");
  }
  if (options.clientID !== undefined && (typeof options.clientID !== "string" || !options.clientID.trim())) {
    throw new Error("clientID must be a non-empty UUID.");
  }
  const roomId = options.roomId !== undefined ? validId(options.roomId, "roomId") : undefined;
  const path = "/messages/" + seq + "/edit";
  const lookup: RevisionLookup =
    options.revision !== undefined
      ? { revision: options.revision, source: "caller-supplied revision" }
      : await lookupRevision(t, Number(seq), roomId);
  const body = {
    clientID: options.clientID ?? crypto.randomUUID(),
    revision: lookup.revision,
    text,
  };
  try {
    return (await postRecord(t, path, body)) as unknown as EditMessageResponse;
  } catch (err) {
    if (
      err instanceof ApolloApiError &&
      (err.status === 409 ||
        err.status === 412 ||
        ((err.status === 400 || err.status === 422) &&
          /revision|stale|conflict|changed|check the edit request/i.test(err.apiMessage ?? "")))
    ) {
      const explanation =
        (err.apiMessage ?? err.message) +
        " Sent revision " + lookup.revision + " (" + lookup.source + ")." +
        " revision must be the message's current edit revision: 0 for an unedited message, otherwise the message's editCount" +
        " from /state or room history, or the revision returned by the previous edit." +
        " Do not use the room's revision. To retry the same edit, reuse its clientID and original revision.";
      const wrapped = new ApolloApiError({
        status: err.status,
        path: err.path,
        apiMessage: explanation,
        body: err.body,
      });
      wrapped.cause = err;
      throw wrapped;
    }
    throw err;
  }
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
