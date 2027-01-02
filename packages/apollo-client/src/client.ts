import type { FriendRequest, FriendRequests, Timestamp } from "./types.js";
import { parseAppleMusicSongLink } from "./song-links.js";
import crypto from "node:crypto";
import * as groups from "./groups.js";
import * as conversations from "./conversations.js";
import * as messages from "./messages.js";
import * as voice from "./voice.js";
import * as video from "./video.js";
import * as notifications from "./notifications.js";
import * as stories from "./stories.js";
import * as reports from "./reports.js";
import * as chatMedia from "./chat-media.js";
import * as discovery from "./discovery.js";
import type {
  ChatMuteResponse,
  ChatMuteUntil,
  ChatOkResponse,
  ChatPinsResponse,
  MarkChatReadOptions,
  MarkChatUnreadOptions,
  MarkChatUnreadResult,
} from "./conversations.js";
import type {
  ChatActivity,
  EditMessageOptions,
  EditMessageResponse,
  ReplyToStoryOptions,
  ReplyToNoteOptions,
  SendResult,
  SetTypingOptions,
  SetTypingResult,
  StoryDetailOptions,
  StoryDetailResponse,
  StoryViewResponse,
} from "./messages.js";
import type {
  GroupAccessMode,
  GroupInviteLink,
  GroupJoinResult,
  GroupMutationResult,
  GroupPreview,
  UpdateGroupDetailsOptions,
} from "./groups.js";
import {
  listRecipients,
  respondToCollaboration,
  sendToRecipients,
  type StoryCollaborators,
  type StoryCollaborationResponse,
  type StoryShareRecipients,
} from "./collaborations.js";
import { toStoryMedia } from "./media.js";
import {
  parseChatPreferences,
  parsePrivacySettings,
  PRIVACY_FIELDS,
  validateSettingsPatch,
  type PrivacySettings,
  type SetPrivacyOptions,
  type ChatPreferences,
  type SetChatPreferencesOptions,
} from "./privacy.js";
import {
  ApolloApiError,
  ApolloHttpTransport,
  DEFAULT_APOLLO_BASE_URL,
  type FetchLike,
  isRecord,
} from "./http.js";
import type {
  ApiReply,
  AppState,
  CreateStoryOptions,
  CreateStoryResponse,
  ReshareStoryOptions,
  ReshareStoryResponse,
  SessionsResponse,
  EndSessionsTarget,
  EndSessionsResponse,
  DiscoverResponse,
  LinkAction,
  LoginRequest,
  DeleteNoteResponse,
  MeetupEvent,
  Note,
  NoteVote,
  SetNoteResponse,
  VoteNoteResponse,
  NotificationSkip,
  NotificationsHistoryResponse,
  OkResponse,
  PollStateResult,
  ProfileDetailResponse,
  Room,
  RoomHistoryResponse,
  SendMessageOptions,
  CancelEventOptions,
  EditEventOptions,
  CreateEventOptions,
  CreateEventResponse,
  RsvpEventOptions,
  SetBioResponse,
  SetProfileOptions,
  Story,
  StoryPollResult,
  StoryPollReadResult,
  StoryViewersResponse,
  StoryMedia,
  GetStoryMediaOptions,
  UserProfile,
} from "./types.js";

export interface ApolloClientOptions {
  token?: string | null;
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  userAgent?: string;
}

export interface PollStateOptions {
  etag?: string | null;
  roomId?: string;
  ignoreCachedEtag?: boolean;
}

export interface GetRoomHistoryOptions {
  before?: number;
}

export interface ListNotificationsOptions {
  newFirst?: boolean;
  before?: string | number;
  skip?: NotificationSkip;
}

export interface DiscoverUsersOptions {
  query?: string;
  cursor?: string;
}

function unwrapUserProfile(payload: unknown, endpoint: string): UserProfile {
  if (isRecord(payload)) {
    if (isRecord(payload.profile) && typeof payload.profile.id === "string") {
      return payload.profile as unknown as UserProfile;
    }
    if (typeof payload.id === "string") {
      return payload as unknown as UserProfile;
    }
  }
  throw new Error(`Unexpected response shape from ${endpoint}: expected UserProfile.`);
}

export class ApolloClient {
  readonly transport: ApolloHttpTransport;
  private cachedEtag: string | null = null;
  private cachedState: AppState | null = null;
  private settingsQueue: Promise<unknown> = Promise.resolve();

  private serializeSettings<T>(action: () => Promise<T>): Promise<T> {
    const next = this.settingsQueue.then(action, action);
    this.settingsQueue = next.catch(() => undefined);
    return next;
  }

  constructor(options: ApolloClientOptions = {}) {
    this.transport = new ApolloHttpTransport({
      baseUrl: options.baseUrl ?? DEFAULT_APOLLO_BASE_URL,
      token: options.token ?? null,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      userAgent: options.userAgent,
    });
  }

  setToken(token: string | null): void {
    this.transport.setToken(token);
  }

  getCachedEtag(): string | null {
    return this.cachedEtag;
  }

  getCachedState(): AppState | null {
    return this.cachedState;
  }

  /** POST /challenge — request a server-issued OIDC nonce for login. */
  async createChallenge(): Promise<{ nonce: string }> {
    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: "/challenge",
      body: {},
      requireAuth: false,
    });
    if (!res.data || typeof res.data.nonce !== "string") {
      throw new Error("POST /challenge did not return a string nonce.");
    }
    return { nonce: res.data.nonce };
  }

  /** POST /login — exchange a Google id_token or Apple identityToken for an Apollo session token. */
  async login(request: LoginRequest): Promise<ApiReply & { token: string }> {
    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: "/login",
      body: {
        provider: request.provider,
        token: request.token,
      },
      requireAuth: false,
    });
    if (!res.data || typeof res.data.token !== "string") {
      throw new Error("POST /login did not return a session token.");
    }
    return { ...res.data, token: res.data.token };
  }

  /** GET /me — fetch and validate the current authenticated user's profile. */
  async getMe(): Promise<UserProfile> {
    const res = await this.transport.request<unknown>({
      method: "GET",
      path: "/me",
    });
    return unwrapUserProfile(res.data, "GET /me");
  }

  /**
   * PUT /me — update the current user's profile (name, username, birthday, optional base64 JPEG avatar).
   * Automatically merges omitted name/username/birthday from GET /me when updating a subset of fields.
   */
  async setProfile(options: SetProfileOptions): Promise<UserProfile> {
    let name = options.name;
    let username = options.username;
    let birthday = options.birthday;

    if (name === undefined || username === undefined || birthday === undefined) {
      const current = await this.getMe();
      name = name ?? current.name;
      username = username ?? current.username;
      birthday = birthday ?? current.birthday;
    }

    const body: Record<string, unknown> = {};
    if (name !== undefined) body.name = name;
    if (username !== undefined) body.username = username;
    if (birthday !== undefined) body.birthday = birthday;
    if (options.avatar !== undefined) body.avatar = options.avatar;

    const res = await this.transport.request<unknown>({
      method: "PUT",
      path: "/me",
      body,
    });
    return unwrapUserProfile(res.data, "PUT /me");
  }

  /**
   * POST /me/bio — set the current user's bio. Pass an empty string to clear it.
   * @username mentions are parsed server-side and returned in bioMentions.
   */
  async setBio(bio: string): Promise<SetBioResponse> {
    const res = await this.transport.request<SetBioResponse>({
      method: "POST",
      path: "/me/bio",
      body: { bio },
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /me/bio returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * GET /state — master sync/poll endpoint with ETag / If-None-Match and optional X-Huddle-Room.
   * Lowercases roomId to match UUID.uuidString.lowercased() in the iOS client.
   */
  async pollState(options: PollStateOptions = {}): Promise<PollStateResult> {
    const headers: Record<string, string> = {};
    const effectiveEtag =
      options.ignoreCachedEtag ? null : options.etag !== undefined ? options.etag : this.cachedEtag;

    if (effectiveEtag) {
      headers["If-None-Match"] = effectiveEtag;
    }
    if (options.roomId) {
      headers["X-Huddle-Room"] = options.roomId.toLowerCase();
    }

    const res = await this.transport.request<AppState>({
      method: "GET",
      path: "/state",
      headers,
    });

    if (res.status === 304) {
      return { kind: "not_modified", etag: res.etag ?? effectiveEtag ?? null };
    }

    if (!res.data || !isRecord(res.data)) {
      throw new Error("GET /state returned an empty or non-object payload.");
    }

    this.cachedEtag = res.etag;
    this.cachedState = res.data;
    return { kind: "updated", etag: res.etag, state: res.data };
  }

  private async ensureState(options: { forceRefresh?: boolean; roomId?: string } = {}): Promise<AppState> {
    const result = await this.pollState({
      ignoreCachedEtag: options.forceRefresh || this.cachedState === null,
      roomId: options.roomId,
    });
    if (result.kind === "updated") {
      return result.state;
    }
    if (this.cachedState) {
      return this.cachedState;
    }
    const fresh = await this.pollState({ ignoreCachedEtag: true, roomId: options.roomId });
    if (fresh.kind !== "updated") {
      throw new Error("GET /state returned 304 Not Modified without a cached snapshot.");
    }
    return fresh.state;
  }

  /** List chat rooms via GET /state (no standalone GET /rooms endpoint exists). */
  async listRooms(options: { forceRefresh?: boolean } = {}): Promise<Room[]> {
    const state = await this.ensureState(options);
    return state.rooms ?? [];
  }

  /** POST /rooms — create or open a 1:1 or group chat room with the given member user IDs. */
  async createRoom(members: string[]): Promise<ApiReply> {
    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: "/rooms",
      body: { members },
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /rooms returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /rooms/{roomId} — send a message to a chat room.
   * Lowercases roomId to match UUID.uuidString.lowercased() in the iOS client.
   */
  async sendMessage(roomId: string, options: SendMessageOptions): Promise<ApiReply> {
    if (!options.text && !options.photo && !options.snap && !options.gifID) {
      throw new Error("sendMessage requires at least one of text, photo, snap, or gifID.");
    }
    const attachmentCount =
      (options.photo !== undefined ? 1 : 0) +
      (options.snap !== undefined ? 1 : 0) +
      (options.gifID !== undefined ? 1 : 0);
    if (attachmentCount > 1) {
      throw new Error("sendMessage accepts at most one attachment (photo, snap, or gifID).");
    }
    const normalizedId = encodeURIComponent(roomId.toLowerCase());
    const body: Record<string, unknown> = {
      clientID: options.clientID ?? crypto.randomUUID(),
      autoRead: options.autoRead ?? true,
      requestReceipts: options.requestReceipts ?? true,
    };
    if (options.text !== undefined) body.text = options.text;
    if (options.photo !== undefined) body.photo = options.photo;
    if (options.snap !== undefined) {
      video.validateVideoPreview(options.snap);
      body.snap = options.snap;
    }
    if (options.gifID !== undefined) body.gifID = options.gifID;
    const replyTo = options.replyTo ?? options.reply?.seq;
    if (replyTo !== undefined) body.replyTo = replyTo;
    if (options.mentions !== undefined) body.mentions = options.mentions;

    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: `/rooms/${normalizedId}`,
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /rooms/${normalizedId} returned an invalid payload.`);
    }
    return res.data;
  }

  /**
   * POST /messages/{seq}/reaction — add, change, or clear (empty string) a reaction on a message.
   */
  async reactMessage(messageSeq: number | string, reaction: string): Promise<ApiReply> {
    const id = encodeURIComponent(String(messageSeq));
    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: `/messages/${id}/reaction`,
      body: { reaction },
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /messages/${id}/reaction returned an invalid payload.`);
    }
    return res.data;
  }

  /**
   * POST /rooms/{roomId}/story — reply to a story. The chat message gets storyCard { kind: "reply", id: storyId }.
   */
  async replyToStory(roomId: string, storyId: string, options: ReplyToStoryOptions): Promise<SendResult> {
    return messages.replyToStory(this.transport, roomId, storyId, options);
  }

  /** POST /rooms/{roomId} — reply to a note. The chat message gets noteReply { id: noteId }. */
  async replyToNote(roomId: string, noteId: string, options: ReplyToNoteOptions): Promise<SendResult> {
    return messages.replyToNote(this.transport, roomId, noteId, options);
  }

  /** POST /messages/{seq}/edit { clientID, revision, text } — edit the text of a message you sent. */
  async editMessage(messageSeq: number | string, text: string, options: EditMessageOptions = {}): Promise<EditMessageResponse> {
    return messages.editMessage(this.transport, messageSeq, text, options);
  }

  /** POST /rooms/{roomId}/typing — show (active true) or hide (active false) the typing indicator. */
  async setTyping(roomId: string, options: SetTypingOptions): Promise<SetTypingResult> {
    return messages.setTyping(this.transport, roomId, options);
  }

  /** GET /rooms/{roomId}/activity — latest seq, typing users, and delivery statuses. */
  async getChatActivity(roomId: string): Promise<ChatActivity> {
    return messages.getChatActivity(this.transport, roomId);
  }

  /** POST /stories/{storyId}/detail — story metadata; pass the chat message seq when opening a story card. */
  async getStoryDetail(storyId: string, options: StoryDetailOptions = {}): Promise<StoryDetailResponse> {
    return messages.getStoryDetail(this.transport, storyId, options);
  }

  /** POST /stories/{storyId}/view — mark a story as viewed. */
  async markStoryViewed(storyId: string): Promise<StoryViewResponse> {
    return messages.markStoryViewed(this.transport, storyId);
  }

  /** GET /messages/{seq}/voice — download a voice message. */
  async getVoiceMessage(messageSeq: number | string): Promise<voice.VoiceMessage> {
    return voice.getVoiceMessage(this.transport, messageSeq);
  }

  /** Find the voiceDuration of a message in /state or room history. */
  async getVoiceMessageDuration(messageSeq: number | string, roomId?: string): Promise<number | undefined> {
    return voice.getVoiceMessageDuration(this.transport, messageSeq, roomId);
  }

  /** GET /messages/{seq}/video — download a chat video. */
  async getVideoMessage(messageSeq: number | string): Promise<video.VideoMessage> {
    return video.getVideoMessage(this.transport, messageSeq);
  }

  /** POST /rooms/{roomId}/video — send a finalized H.264 MP4 with a JPEG preview. */
  async sendVideoMessage(
    roomId: string,
    movie: Uint8Array | string,
    options: video.SendVideoMessageOptions,
  ): Promise<video.SendVideoMessageResponse> {
    return video.sendVideoMessage(this.transport, roomId, movie, options);
  }

  /** POST /rooms/{roomId} — send an MP4/M4A voice message. */
  async sendVoiceMessage(
    roomId: string,
    audio: Uint8Array | string,
    options: voice.SendVoiceMessageOptions = {},
  ): Promise<voice.SendVoiceMessageResponse> {
    return voice.sendVoiceMessage(this.transport, roomId, audio, options);
  }

  /** POST /messages/{seq}/unsend — unsend/delete a message you sent. */
  async unsendMessage(messageSeq: number | string): Promise<ApiReply> {
    const id = encodeURIComponent(String(messageSeq));
    const res = await this.transport.request<ApiReply>({
      method: "POST",
      path: `/messages/${id}/unsend`,
      body: {},
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /messages/${id}/unsend returned an invalid payload.`);
    }
    return res.data;
  }

  /**
   * POST /rooms/{roomId}/history — fetch earlier messages before a given sequence number.
   * Note: Confirmed as POST with JSON body { before } in FUN_10056289c.
   */
  async getRoomHistory(
    roomId: string,
    options: GetRoomHistoryOptions = {},
  ): Promise<RoomHistoryResponse> {
    const normalizedId = encodeURIComponent(roomId.toLowerCase());
    const body = options.before !== undefined ? { before: options.before } : {};
    const res = await this.transport.request<RoomHistoryResponse>({
      method: "POST",
      path: `/rooms/${normalizedId}/history`,
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /rooms/${normalizedId}/history returned an invalid payload.`);
    }
    return res.data;
  }

  /** List your own and your friends' active notes via GET /state. */
  async listNotes(options: { forceRefresh?: boolean } = {}): Promise<Note[]> {
    const state = await this.ensureState(options);
    if (state.notes === undefined || state.notes === null) return [];
    if (!Array.isArray(state.notes)) {
      throw new Error("GET /state returned an invalid notes payload.");
    }
    return state.notes;
  }

  /**
   * POST /me/note — publish a note of 1–60 characters. Notes expire after about 24 hours.
   * Posting while a note exists reports a conflict; use deleteNote() to remove the existing note first.
   */
  async setNote(text: string): Promise<Note> {
    if (typeof text !== "string" || !text.trim() || text.length > 60) {
      throw new Error("setNote requires a non-empty note of up to 60 characters.");
    }

    const conflict = (status: number, path: string, body: unknown) =>
      new ApolloApiError({
        status,
        path,
        apiMessage:
          "Your note changed. Reopen it to try again. A note already exists and cannot be changed directly. Delete the existing note first (deleteNote / apollo_delete_note) or wait until it expires (about 24 hours after creation).",
        body,
      });

    let res;
    try {
      res = await this.transport.request<SetNoteResponse>({
        method: "POST",
        path: "/me/note",
        body: { text },
      });
    } catch (err) {
      if (
        err instanceof ApolloApiError &&
        err.apiMessage?.includes("Your note changed. Reopen it to try again.")
      ) {
        throw conflict(err.status, err.path, err.body);
      }
      throw err;
    }

    const data: unknown = res.data;
    if (
      isRecord(data) &&
      typeof data.error === "string" &&
      data.error.includes("Your note changed. Reopen it to try again.")
    ) {
      throw conflict(res.status, "/me/note", data);
    }
    if (!isRecord(data) || !isRecord(data.note) || typeof data.note.id !== "string") {
      throw new Error("POST /me/note returned an invalid payload.");
    }
    return data.note as unknown as Note;
  }

  /** POST /me/note — delete your current note by its ID. */
  async deleteNote(noteId: string): Promise<DeleteNoteResponse> {
    if (typeof noteId !== "string" || !noteId.trim()) {
      throw new Error("deleteNote requires a non-empty noteId.");
    }
    const res = await this.transport.request<DeleteNoteResponse>({
      method: "POST",
      path: "/me/note",
      body: { remove: noteId },
    });
    if (!res.data || !isRecord(res.data) || res.data.ok !== true) {
      throw new Error("POST /me/note (delete) returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /notes/{noteId}/vote — vote on another user's note.
   * Only 1 (upvote) is verified live. -1 (downvote) and 0 (clear vote) are inferred and unverified.
   */
  async voteNote(noteId: string, vote: number): Promise<VoteNoteResponse> {
    if (typeof noteId !== "string" || !noteId.trim() || noteId === "." || noteId === "..") {
      throw new Error("voteNote requires a valid non-empty noteId.");
    }
    if (vote !== 1 && vote !== -1 && vote !== 0) {
      throw new Error("voteNote requires vote to be 1 (upvote), -1 (downvote), or 0 (clear vote).");
    }
    const path = "/notes/" + encodeURIComponent(noteId) + "/vote";
    const res = await this.transport.request<VoteNoteResponse>({
      method: "POST",
      path,
      body: { vote: vote as NoteVote },
    });
    if (
      !res.data ||
      !isRecord(res.data) ||
      typeof res.data.score !== "number" ||
      typeof res.data.vote !== "number"
    ) {
      throw new Error("POST " + path + " returned an invalid payload.");
    }
    return res.data;
  }

  /** Read profile privacy from GET /state (profilePrivacy). */
  async getPrivacy(): Promise<PrivacySettings> {
    const state = await this.ensureState({ forceRefresh: true });
    return parsePrivacySettings(state.profilePrivacy, "GET /state");
  }

  /** POST /me/privacy — merge changes into current settings and send the full object. */
  async setPrivacy(options: SetPrivacyOptions): Promise<PrivacySettings> {
    validateSettingsPatch(options, "privacy");
    const patch = { ...options };
    return this.serializeSettings(async () => {
      const current = await this.getPrivacy();
      const body = { ...current };
      for (const key of PRIVACY_FIELDS) {
        const value = patch[key];
        if (value !== undefined) body[key] = value;
      }
      const res = await this.transport.request<unknown>({ method: "POST", path: "/me/privacy", body });
      return parsePrivacySettings(isRecord(res.data) ? res.data.profilePrivacy : null, "POST /me/privacy");
    });
  }

  /** Read chat preferences from GET /state (chatActivity). */
  async getChatPreferences(): Promise<ChatPreferences> {
    const state = await this.ensureState({ forceRefresh: true });
    return parseChatPreferences(state.chatActivity, "GET /state");
  }

  /** POST /me/chat — merge changes into current chat preferences and send both fields. */
  async setChatPreferences(options: SetChatPreferencesOptions): Promise<ChatPreferences> {
    validateSettingsPatch(options, "chat");
    const patch = { ...options };
    return this.serializeSettings(async () => {
      const body = await this.getChatPreferences();
      if (patch.typing !== undefined) body.typing = patch.typing;
      if (patch.receipts !== undefined) body.receipts = patch.receipts;
      const res = await this.transport.request<unknown>({ method: "POST", path: "/me/chat", body });
      return parseChatPreferences(isRecord(res.data) ? res.data.chatActivity : null, "POST /me/chat");
    });
  }

  /** Read whether blasts are muted from GET /state (blast.muted). */
  async getBlastsMuted(): Promise<boolean> {
    const state = await this.ensureState({ forceRefresh: true });
    if (typeof state.blast?.muted !== "boolean") {
      throw new Error("GET /state returned missing or invalid blast settings.");
    }
    return state.blast.muted;
  }

  /** POST /me/blasts — mute or unmute blasts. Returns the resulting muted value. */
  async setBlastsMuted(muted: boolean): Promise<boolean> {
    if (typeof muted !== "boolean") {
      throw new Error("setBlastsMuted requires muted to be a boolean.");
    }
    return this.serializeSettings(async () => {
      const res = await this.transport.request<unknown>({ method: "POST", path: "/me/blasts", body: { muted } });
      if (!isRecord(res.data) || typeof res.data.muted !== "boolean") {
        throw new Error("POST /me/blasts returned an invalid payload.");
      }
      return res.data.muted;
    });
  }

  /** List active stories via GET /state (no standalone GET /stories endpoint exists). */
  async listStories(options: { forceRefresh?: boolean } = {}): Promise<Story[]> {
    const state = await this.ensureState(options);
    return state.stories ?? [];
  }

  /**
   * POST /stories — publish a photo, text, or video story.
   * Verified live: accepts base64 JPEG under `photo`, `text` (sent as an empty string when omitted), `public` boolean, and `clientID`.
   */
  async createStory(options: CreateStoryOptions): Promise<CreateStoryResponse> {
    if (!options.photo && !options.text && !options.poll && !options.video) {
      throw new Error("createStory requires at least one of photo (base64 JPEG), text, poll, or video.");
    }
    if (options.video !== undefined && !options.photo) {
      throw new Error("createStory video requires photo, the JPEG preview.");
    }
    if (options.songLink !== undefined && options.musicId !== undefined) {
      throw new Error("createStory cannot specify both songLink and musicId.");
    }
    const body: Record<string, unknown> = {
      public: options.isPublic ?? false,
      clientID: options.clientID ?? crypto.randomUUID(),
    };
    if (options.photo !== undefined) body.photo = options.photo;
    if (options.video !== undefined) {
      const movie = video.validateVideoFile(options.video, {
        maxBytes: video.MAX_STORY_VIDEO_BYTES,
        maxSeconds: video.MAX_STORY_VIDEO_DURATION_SECONDS,
        label: "Story video",
      });
      video.validateVideoPreview(options.photo!);
      body.video = movie.toString("base64");
    }
    // Required even without words: when it is missing the server answers 400 "Check text.".
    body.text = options.text ?? "";
    if (options.overlayText !== undefined) body.overlayText = options.overlayText;
    if (options.notifyTags !== undefined) body.notifyTags = options.notifyTags;

    if (options.poll !== undefined) {
      const question = options.poll.question.trim();
      const pollOptions = options.poll.options.map((o) => o.trim()).filter((o) => o.length > 0);
      if (!question) {
        throw new Error("createStory poll requires a non-empty question.");
      }
      if (pollOptions.length < 2 || pollOptions.length > 4) {
        throw new Error("createStory poll requires between 2 and 4 non-empty options.");
      }
      body.poll = {
        question,
        options: pollOptions,
        x: options.poll.x ?? 0.5,
        y: options.poll.y ?? 0.5,
        scale: options.poll.scale ?? 1,
        rotation: options.poll.rotation ?? 0,
        aspect: options.poll.aspect ?? 0.75,
      };
    }

    if (options.songLink !== undefined) {
      body.songLink = parseAppleMusicSongLink(options.songLink).songLink;
    }
    if (options.musicId !== undefined) body.musicId = options.musicId;
    if (options.musicVolume !== undefined) body.musicVolume = options.musicVolume;
    if (options.originalVolume !== undefined) body.originalVolume = options.originalVolume;

    const res = await this.transport.request<CreateStoryResponse>({
      method: "POST",
      path: "/stories",
      body,
    });
    if (!res.data || !isRecord(res.data) || typeof res.data.id !== "string") {
      throw new Error("POST /stories did not return a story id.");
    }
    return res.data;
  }

  /** GET /stories/{storyId}/poll — read poll results without casting a vote. */
  async getPollResults(storyId: string): Promise<StoryPollReadResult> {
    if (typeof storyId !== "string" || !storyId.trim() || storyId === "." || storyId === "..") {
      throw new Error("getPollResults requires a valid non-empty storyId.");
    }
    const path = "/stories/" + encodeURIComponent(storyId) + "/poll";
    const res = await this.transport.request<StoryPollReadResult>({ method: "GET", path });
    const data = res.data;
    if (
      !data ||
      !isRecord(data) ||
      typeof data.closed !== "boolean" ||
      (data.choice !== undefined && data.choice !== null && typeof data.choice !== "number") ||
      (data.counts !== undefined &&
        (!Array.isArray(data.counts) || !data.counts.every((count) => typeof count === "number")))
    ) {
      throw new Error("GET " + path + " returned an invalid payload.");
    }
    return data as unknown as StoryPollReadResult;
  }

  /** POST /stories/{storyId}/poll — vote for a zero-based option index on a story poll. */
  async votePoll(storyId: string, choice: number): Promise<StoryPollResult> {
    if (typeof storyId !== "string" || !storyId.trim() || storyId === "." || storyId === "..") {
      throw new Error("votePoll requires a valid non-empty storyId.");
    }
    if (!Number.isSafeInteger(choice) || choice < 0) {
      throw new Error("votePoll requires choice to be a non-negative integer option index.");
    }
    const path = "/stories/" + encodeURIComponent(storyId) + "/poll";
    const res = await this.transport.request<StoryPollResult>({
      method: "POST",
      path,
      body: { choice },
    });
    const data = res.data;
    if (
      !data ||
      !isRecord(data) ||
      typeof data.closed !== "boolean" ||
      (data.choice !== null && typeof data.choice !== "number") ||
      !Array.isArray(data.counts) ||
      !data.counts.every((count) => typeof count === "number")
    ) {
      throw new Error("POST " + path + " returned an invalid payload.");
    }
    return data as unknown as StoryPollResult;
  }

  /**
   * POST /stories/{storyId} — delete one of your published stories ({ action: "delete" }).
   * Deleting a story leaves invitation and share messages in chat, where they show as unavailable.
   */
  /**
   * POST /story-reshares { original, text, public, clientID } — add someone's story to your story.
   * The new story has image 0 and video 0, and embed is the original.
   * The reshare uses the audience you pass and ends when the original story ends.
   * Verified live on build 65: 200 { id, created, isPublic, mentions }.
   */
  async reshareStory(options: ReshareStoryOptions): Promise<ReshareStoryResponse> {
    if (typeof options.original !== "string" || !options.original.trim()) {
      throw new Error("reshareStory requires the original story id.");
    }
    if (typeof options.public !== "boolean") {
      throw new Error("reshareStory requires public to be a boolean audience.");
    }
    if (options.text !== undefined && typeof options.text !== "string") {
      throw new Error("reshareStory text must be a string.");
    }
    const body = {
      original: options.original.trim().toLowerCase(),
      text: options.text ?? "",
      public: options.public,
      clientID: (options.clientID ?? crypto.randomUUID()).toLowerCase(),
    };
    const res = await this.transport.request<ReshareStoryResponse>({
      method: "POST",
      path: "/story-reshares",
      body,
    });
    if (!res.data || !isRecord(res.data) || typeof res.data.id !== "string") {
      throw new Error("POST /story-reshares did not return a story id.");
    }
    return res.data;
  }

  /**
   * GET /sessions — list signed-in sessions. Read-only.
   * To sign sessions out, use endSessions().
   */
  async listSessions(): Promise<SessionsResponse> {
    const res = await this.transport.request<SessionsResponse>({
      method: "GET",
      path: "/sessions",
    });
    if (!res.data || !isRecord(res.data) || !Array.isArray(res.data.sessions)) {
      throw new Error("GET /sessions returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /sessions/end — sign out one session { id }, every other session { others: true },
   * or every session including the current one { all: true }. Exactly one target is required.
   * Shape from iOS 1.0.2 (65). Not verified live.
   */
  async endSessions(target: EndSessionsTarget): Promise<EndSessionsResponse> {
    if (!isRecord(target)) {
      throw new Error("endSessions requires exactly one of { id }, { others: true }, or { all: true }.");
    }
    const t = target as Record<string, unknown>;
    const keys = Object.keys(t);
    let body: { id: string } | { others: true } | { all: true };
    if (keys.length === 1 && keys[0] === "id") {
      if (typeof t.id !== "string" || !t.id.trim()) {
        throw new Error("endSessions requires id to be a non-empty session id.");
      }
      body = { id: t.id };
    } else if (keys.length === 1 && keys[0] === "others" && t.others === true) {
      body = { others: true };
    } else if (keys.length === 1 && keys[0] === "all" && t.all === true) {
      body = { all: true };
    } else {
      throw new Error("endSessions requires exactly one of { id }, { others: true }, or { all: true }.");
    }
    const res = await this.transport.request<EndSessionsResponse>({
      method: "POST",
      path: "/sessions/end",
      body,
    });
    if (res.status === 304 || !isRecord(res.data)) {
      throw new Error("POST /sessions/end returned an invalid payload. Check listSessions() before retrying, because the sign-out may have taken effect.");
    }
    return res.data;
  }

  async deleteStory(storyId: string): Promise<OkResponse> {
    const normalizedId = encodeURIComponent(storyId);
    const res = await this.transport.request<OkResponse>({
      method: "POST",
      path: `/stories/${normalizedId}`,
      body: { action: "delete" },
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /stories/${normalizedId} (delete) returned an invalid payload.`);
    }
    return res.data;
  }

  /**
   * Fetch a story's photo or video. Photos use GET /stories/{id};
   * video stories use GET /stories/{id}/video, while GET /stories/{id} returns their still image.
   */
  async getStoryMedia(storyId: string, options: GetStoryMediaOptions = {}): Promise<StoryMedia> {
    if (typeof storyId !== "string" || !storyId.trim() || storyId === "." || storyId === "..") {
      throw new Error("getStoryMedia requires a valid non-empty storyId.");
    }
    let path = "/stories/" + encodeURIComponent(storyId);
    if (!options.thumbnailOnly) {
      const state = await this.ensureState();
      const story = (state.stories ?? []).find(
        (item) => item.id.toLowerCase() === storyId.toLowerCase(),
      );
      if (story?.video) path += "/video";
    }
    const res = await this.transport.requestBinary(path);
    return toStoryMedia(res.data, res.contentType);
  }

  /** List friends eligible for collaboration invites and the invitations already sent. */
  async getStoryCollaborators(storyId: string): Promise<StoryCollaborators> {
    return (await listRecipients(this.transport, storyId, "invite")) as StoryCollaborators;
  }

  /** Invite friends to collaborate on an existing story. Sends a chat message to each friend. */
  async inviteStoryCollaborators(storyId: string, userIds: string[]): Promise<StoryCollaborators> {
    return (await sendToRecipients(this.transport, storyId, userIds, "invite")) as StoryCollaborators;
  }

  /**
   * Revoke a collaboration invitation or remove a collaborator from your story.
   * This does not remove the invitation message from the chat; use unsendMessage() for that.
   */
  async removeStoryCollaborator(storyId: string, userId: string): Promise<StoryCollaborationResponse> {
    return respondToCollaboration(this.transport, storyId, "revoke", userId);
  }

  /** Accept a received collaboration invitation and show the story on your profile. Not verified live. */
  async acceptStoryCollaboration(storyId: string): Promise<StoryCollaborationResponse> {
    return respondToCollaboration(this.transport, storyId, "join");
  }

  /** Remove a collaborative story from your profile. Not verified live. */
  async hideStoryCollaboration(storyId: string): Promise<StoryCollaborationResponse> {
    return respondToCollaboration(this.transport, storyId, "hide");
  }

  /** List friends who can receive this story in chat and those it was already sent to. */
  async getStoryShareRecipients(storyId: string): Promise<StoryShareRecipients> {
    return listRecipients(this.transport, storyId, "share");
  }

  /** Send an existing story to specific friends as chat messages, without inviting them to collaborate. */
  async sendStory(storyId: string, userIds: string[]): Promise<StoryShareRecipients> {
    return sendToRecipients(this.transport, storyId, userIds, "share");
  }

  /**
   * POST /rooms — create a group chat with at least two other accepted friends.
   * One member opens the existing direct chat instead of creating a group.
   */
  async createGroup(members: string[]): Promise<ApiReply> {
    if (!Array.isArray(members) || members.length < 2) {
      throw new Error("createGroup requires at least two member user IDs.");
    }
    const ids = [...new Set(members.map((id) => {
      if (typeof id !== "string" || !id.trim()) throw new Error("member user IDs must be non-empty.");
      return id.toLowerCase();
    }))];
    if (ids.length < 2) throw new Error("createGroup requires at least two member user IDs.");
    return this.createRoom(ids);
  }

  /** POST /groups/preview — preview a group invitation without joining. */
  async previewGroupInvite(linkOrCode: string): Promise<GroupPreview> {
    return groups.previewGroup(this.transport, linkOrCode);
  }

  /** POST /groups/join — join a group from an invitation link or code. */
  async joinGroupInvite(linkOrCode: string): Promise<GroupJoinResult> {
    return groups.joinGroup(this.transport, linkOrCode);
  }

  /** GET /rooms/{roomId}/invite — read the group's invitation link. */
  async getGroupInviteLink(roomId: string): Promise<GroupInviteLink> {
    return groups.getInviteLink(this.transport, roomId);
  }

  /**
   * POST /rooms/{roomId}/access — open (make public), close (make private), or replace (reset the invite link).
   * revision is the current group.revision.
   */
  async setGroupAccess(roomId: string, mode: GroupAccessMode, revision: number): Promise<GroupMutationResult> {
    return groups.setAccess(this.transport, roomId, mode, revision);
  }

  /** POST /rooms/{roomId}/details — rename a group or change its photo. Creator only. */
  async updateGroupDetails(roomId: string, options: UpdateGroupDetailsOptions): Promise<GroupMutationResult> {
    return groups.updateDetails(this.transport, roomId, options);
  }

  /** POST /rooms/{roomId}/add — add one accepted friend to an open public group. */
  async addGroupMember(roomId: string, friendId: string): Promise<GroupMutationResult> {
    return groups.addMember(this.transport, roomId, friendId);
  }

  /** POST /rooms/{roomId}/leave — leave a group. */
  async leaveGroup(roomId: string): Promise<GroupMutationResult> {
    return groups.leaveGroup(this.transport, roomId);
  }

  /** GET /rooms/{roomId}/photo — download the group's custom photo. */
  async getGroupPhoto(roomId: string): Promise<{ data: Uint8Array; contentType: string }> {
    return groups.getPhoto(this.transport, roomId);
  }

  /** POST /rooms/{roomId}/pin { pinned: true } — pin a chat to the top of the chat list. */
  async pinChat(roomId: string): Promise<ChatPinsResponse> {
    return conversations.setPinned(this.transport, roomId, true);
  }

  /** POST /rooms/{roomId}/pin { pinned: false } — unpin a chat. */
  async unpinChat(roomId: string): Promise<ChatPinsResponse> {
    return conversations.setPinned(this.transport, roomId, false);
  }

  /**
   * POST /rooms/{roomId}/notifications { until } — mute notifications for a chat.
   * until: "forever" (default) mutes until unmuted; a Unix time in seconds ends the mute then.
   */
  async muteChat(roomId: string, until: ChatMuteUntil = "forever"): Promise<ChatMuteResponse> {
    if (until === 0) throw new Error("muteChat cannot use 0; call unmuteChat instead.");
    return conversations.setMuted(this.transport, roomId, until);
  }

  /** POST /rooms/{roomId}/notifications { until: 0 } — unmute a chat. */
  async unmuteChat(roomId: string): Promise<ChatMuteResponse> {
    return conversations.setMuted(this.transport, roomId, 0);
  }

  /**
   * POST /rooms/{roomId}/unread { through, marker } — mark a chat unread.
   * through must be a visible message seq. marker is a UUID stored as rooms[].reminder.
   */
  async markChatUnread(roomId: string, options: MarkChatUnreadOptions): Promise<MarkChatUnreadResult> {
    return conversations.markUnread(this.transport, roomId, options);
  }

  /**
   * POST /rooms/{roomId} { action: "read", through, reminder? } — mark a chat read.
   * Pass rooms[].reminder when the chat was marked unread manually, or the mark stays.
   */
  async markChatRead(roomId: string, options: MarkChatReadOptions): Promise<ChatOkResponse> {
    return conversations.markRead(this.transport, roomId, options);
  }

  /**
   * POST /rooms/{roomId} { action: "clear", through? } — clear chat history for you only.
   * Without through, every currently visible message is cleared. Not reversible.
   */
  async clearChat(roomId: string, through?: number): Promise<ChatOkResponse> {
    return conversations.clearChat(this.transport, roomId, through);
  }

  /** POST /blocks { user, blocked: true } — block a user. Removes the friendship and hides shared chats and stories. */
  async blockUser(userId: string): Promise<Record<string, unknown>> {
    return conversations.setBlocked(this.transport, userId, true);
  }

  /** POST /blocks { user, blocked: false } — unblock a user. */
  async unblockUser(userId: string): Promise<Record<string, unknown>> {
    return conversations.setBlocked(this.transport, userId, false);
  }

  /** GET /state — list users you have blocked. */
  async listBlockedUsers(options: { forceRefresh?: boolean } = {}): Promise<UserProfile[]> {
    const state = await this.ensureState({ forceRefresh: options.forceRefresh ?? true });
    return state.blocked ?? [];
  }

  /** GET /state — list pending incoming and outgoing friend requests. */
  async listFriendRequests(options: { forceRefresh?: boolean } = {}): Promise<FriendRequests> {
    const state = await this.ensureState(options);
    const times = new Map<string, Timestamp>();
    for (const n of state.notifications ?? []) {
      if (!n || n.kind !== "request") continue;
      const actor = isRecord(n.actor) ? n.actor.id : n.actor;
      if (typeof actor !== "string" || (typeof n.created !== "number" && typeof n.created !== "string")) continue;
      const previous = times.get(actor);
      if (previous === undefined || (typeof previous === "number" && typeof n.created === "number" && n.created > previous)) {
        times.set(actor, n.created);
      }
    }
    const convert = (list: unknown, incoming: boolean): FriendRequest[] => {
      if (!Array.isArray(list)) return [];
      const result: FriendRequest[] = [];
      for (const u of list) {
        if (!isRecord(u) || typeof u.id !== "string" || !u.id) continue;
        const item: FriendRequest = {
          userId: u.id,
          username: typeof u.username === "string" ? u.username : null,
          name: typeof u.name === "string" ? u.name : null,
        };
        const direct = [u.created, u.createdAt, u.requestedAt].find(
          (v): v is string | number => typeof v === "string" || typeof v === "number",
        );
        const created = direct ?? (incoming ? times.get(u.id) : undefined);
        if (created !== undefined) item.created = created;
        result.push(item);
      }
      return result;
    };
    return { incoming: convert(state.incoming, true), outgoing: convert(state.outgoing, false) };
  }
  /** GET /stories/{storyId}/viewers — list users who viewed one of your stories. */
  async getStoryViewers(storyId: string): Promise<StoryViewersResponse> {
    const normalizedId = encodeURIComponent(storyId);
    const res = await this.transport.request<StoryViewersResponse>({
      method: "GET",
      path: `/stories/${normalizedId}/viewers`,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`GET /stories/${normalizedId}/viewers returned an invalid payload.`);
    }
    return res.data;
  }

  /** List events/meetups via GET /state (no standalone GET /events endpoint exists). */
  async listEvents(options: { forceRefresh?: boolean } = {}): Promise<MeetupEvent[]> {
    const state = await this.ensureState(options);
    return state.events ?? [];
  }

  /** GET /profiles/{userId} — fetch a member's full profile, bio, pins, and stories. */
  async getProfile(userId: string): Promise<ProfileDetailResponse> {
    const normalizedId = encodeURIComponent(userId);
    const res = await this.transport.request<ProfileDetailResponse>({
      method: "GET",
      path: `/profiles/${normalizedId}`,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`GET /profiles/${normalizedId} returned an invalid payload.`);
    }
    return res.data;
  }

  /** POST /find — look up a user by exact username. */
  async findUser(username: string): Promise<UserProfile> {
    const res = await this.transport.request<unknown>({
      method: "POST",
      path: "/find",
      body: { username },
    });
    return unwrapUserProfile(res.data, "POST /find");
  }

  /** POST /discover — search or browse public discovery. */
  async discoverUsers(options: DiscoverUsersOptions = {}): Promise<DiscoverResponse> {
    const body: Record<string, string> = {};
    if (options.query !== undefined) body.query = options.query;
    if (options.cursor !== undefined) body.cursor = options.cursor;
    const res = await this.transport.request<DiscoverResponse>({
      method: "POST",
      path: "/discover",
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /discover returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /links — manage friend relationships.
   * Server accepts exactly three actions: "request", "accept", and "remove"
   * ("remove" declines an incoming request, cancels an outgoing request, or removes a friend).
   */
  async sendLinkAction(userId: string, action: LinkAction): Promise<OkResponse> {
    const res = await this.transport.request<OkResponse>({
      method: "POST",
      path: "/links",
      body: { user: userId, action },
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error(`POST /links (${action}) returned an invalid payload.`);
    }
    return res.data;
  }

  /** Send a friend request (POST /links { user, action: "request" }). */
  async addFriend(userId: string): Promise<OkResponse> {
    return this.sendLinkAction(userId, "request");
  }

  /** Accept an incoming friend request (POST /links { user, action: "accept" }). */
  async acceptFriend(userId: string): Promise<OkResponse> {
    return this.sendLinkAction(userId, "accept");
  }

  /** Decline an incoming friend request (POST /links { user, action: "remove" }). */
  async declineFriend(userId: string): Promise<OkResponse> {
    return this.sendLinkAction(userId, "remove");
  }

  /** Cancel an outgoing friend request or unfriend an existing friend (POST /links { user, action: "remove" }). */
  async cancelFriend(userId: string): Promise<OkResponse> {
    return this.sendLinkAction(userId, "remove");
  }

  /** POST /notifications/history — fetch paginated notification history. */
  async listNotifications(
    options: ListNotificationsOptions = {},
  ): Promise<NotificationsHistoryResponse> {
    const body: Record<string, unknown> = {};
    if (options.newFirst !== undefined) body.newFirst = options.newFirst;
    if (options.before !== undefined) body.before = options.before;
    if (options.skip !== undefined) body.skip = options.skip;
    const res = await this.transport.request<NotificationsHistoryResponse>({
      method: "POST",
      path: "/notifications/history",
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /notifications/history returned an invalid payload.");
    }
    return res.data;
  }

  /** Convert a Date, ISO-8601 string, or numeric epoch (seconds or ms) into integer Unix epoch seconds. */
  private static toEpochSeconds(input: number | string | Date): number {
    let seconds: number;
    if (input instanceof Date) {
      seconds = Math.floor(input.getTime() / 1000);
    } else if (typeof input === "number") {
      seconds = input > 1e12 ? Math.floor(input / 1000) : Math.floor(input);
    } else {
      const trimmed = input.trim();
      if (/^\d+(\.\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        seconds = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
      } else {
        const parsed = Date.parse(trimmed);
        seconds = Math.floor(parsed / 1000);
      }
    }
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error(`Invalid event date: ${String(input)}`);
    }
    return seconds;
  }

  /**
   * POST /events — create a new event / meetup.
   * Verified live: returns { ok: true, id: "<uuid>" } and auto-adds the host as going.
   */
  async createEvent(options: CreateEventOptions): Promise<CreateEventResponse> {
    const title = options.title.trim();
    const location = options.location.trim();
    if (!title) throw new Error("createEvent requires a non-empty title.");
    if (!location) throw new Error("createEvent requires a non-empty location.");

    const body: Record<string, unknown> = {
      title,
      location,
      date: ApolloClient.toEpochSeconds(options.date),
      visibility: options.visibility ?? "friends",
    };
    if (options.latitude !== undefined) body.latitude = options.latitude;
    if (options.longitude !== undefined) body.longitude = options.longitude;
    if (options.photo !== undefined) body.photo = options.photo;
    if (options.invitees !== undefined) body.invitees = options.invitees;
    if (options.clientID !== undefined) body.clientID = options.clientID;

    const res = await this.transport.request<CreateEventResponse>({
      method: "POST",
      path: "/events",
      body,
    });
    if (!res.data || !isRecord(res.data) || typeof res.data.id !== "string") {
      throw new Error("POST /events (create) returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /events — set your RSVP (going: true/false) and/or add invitees.
   * Verified live: { event, going, revision?, invitees? } -> { ok: true }.
   */
  async rsvpEvent(options: RsvpEventOptions): Promise<OkResponse> {
    if (!options.eventId.trim()) {
      throw new Error("rsvpEvent requires a non-empty eventId.");
    }
    const body: Record<string, unknown> = {
      event: options.eventId,
      going: options.going,
    };
    if (options.revision !== undefined) body.revision = options.revision;
    if (options.invitees !== undefined) body.invitees = options.invitees;

    const res = await this.transport.request<OkResponse>({
      method: "POST",
      path: "/events",
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /events (rsvp) returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /events — cancel an event you host.
   * Verified live: { event, action: "cancel", revision? } -> { ok: true }.
   */
  async cancelEvent(options: CancelEventOptions): Promise<OkResponse> {
    if (!options.eventId.trim()) {
      throw new Error("cancelEvent requires a non-empty eventId.");
    }
    const body: Record<string, unknown> = {
      event: options.eventId,
      action: "cancel",
    };
    if (options.revision !== undefined) body.revision = options.revision;

    const res = await this.transport.request<OkResponse>({
      method: "POST",
      path: "/events",
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /events (cancel) returned an invalid payload.");
    }
    return res.data;
  }

  /**
   * POST /events — edit an upcoming event you host (action: "edit").
   * Server requires revision and visibility ("public" or "private").
   */
  async editEvent(options: EditEventOptions): Promise<OkResponse> {
    if (!options.eventId.trim()) {
      throw new Error("editEvent requires a non-empty eventId.");
    }
    if (typeof options.revision !== "number" || !Number.isSafeInteger(options.revision) || options.revision < 0) {
      throw new Error("editEvent requires revision to be a non-negative integer.");
    }
    const title = options.title.trim();
    const location = options.location.trim();
    if (!title) throw new Error("editEvent requires a non-empty title.");
    if (!location) throw new Error("editEvent requires a non-empty location.");
    if (options.visibility !== "public" && options.visibility !== "private") {
      throw new Error("editEvent requires visibility to be 'public' or 'private'.");
    }
    const body: Record<string, unknown> = {
      action: "edit",
      event: options.eventId.toLowerCase(),
      revision: options.revision,
      title,
      location,
      date: ApolloClient.toEpochSeconds(options.date),
      visibility: options.visibility,
      clientID: options.clientID ?? crypto.randomUUID(),
    };
    if (options.latitude !== undefined) body.latitude = options.latitude;
    if (options.longitude !== undefined) body.longitude = options.longitude;
    if (options.photo !== undefined) body.photo = options.photo;
    if (options.removePhoto !== undefined) body.removePhoto = options.removePhoto;
    if (options.invitees !== undefined) body.invitees = options.invitees;

    const res = await this.transport.request<OkResponse>({
      method: "POST",
      path: "/events",
      body,
    });
    if (!res.data || !isRecord(res.data)) {
      throw new Error("POST /events (edit) returned an invalid payload.");
    }
    return res.data;
  }

  // ---- Notifications ----

  /** POST /notifications/status — mark a notification read or unread. */
  async setNotificationRead(id: number, read: boolean): Promise<OkResponse> {
    return notifications.setNotificationRead(this.transport, id, read);
  }

  /** POST /notifications/opened — record that a notification was opened. */
  async markNotificationOpened(id: number): Promise<OkResponse> {
    return notifications.markNotificationOpened(this.transport, id);
  }

  /** POST /notifications/clear — clear notifications through the given notification id. */
  async clearNotifications(through: number): Promise<OkResponse> {
    return notifications.clearNotifications(this.transport, through);
  }

  // ---- Story pin / audience / vote ----

  /** POST /stories/{storyId} — pin or unpin one of your own stories on your profile (max 12). */
  async pinStory(storyId: string, pinned: boolean): Promise<OkResponse> {
    return stories.pinStory(this.transport, storyId, pinned);
  }

  /** POST /stories/{storyId} — switch one of your own stories between public and friends-only. */
  async setStoryAudience(storyId: string, isPublic: boolean): Promise<OkResponse> {
    return stories.setStoryAudience(this.transport, storyId, isPublic);
  }

  /** POST /stories/{storyId} — upvote (1), downvote (-1), or clear (0) your vote on a story. */
  async voteStory(storyId: string, vote: stories.StoryVoteValue): Promise<OkResponse> {
    return stories.voteStory(this.transport, storyId, vote);
  }

  // ---- Reports ----

  /** POST /messages/{seq}/report — report a chat message. */
  async reportMessage(messageSeq: number | string, reason: reports.ReportReason): Promise<OkResponse> {
    return reports.reportMessage(this.transport, messageSeq, reason);
  }

  /** POST /stories/{storyId} — report another user's story ({ reason }). */
  async reportStory(storyId: string, reason: reports.ReportReason): Promise<OkResponse> {
    return reports.reportStory(this.transport, storyId, reason);
  }

  /** POST /profiles/{userId}/report — report a user profile. */
  async reportProfile(userId: string, reason: reports.ReportReason): Promise<OkResponse> {
    return reports.reportProfile(this.transport, userId, reason);
  }

  /** POST /events/{eventId}/report — report an event. */
  async reportEvent(eventId: string, reason: reports.ReportReason): Promise<OkResponse> {
    return reports.reportEvent(this.transport, eventId, reason);
  }

  // ---- Chat photos, view-once photos, and receipts ----

  /** GET /messages/{seq}/photo — download a chat photo attachment. */
  async getMessagePhoto(messageSeq: number | string): Promise<chatMedia.MessagePhoto> {
    return chatMedia.getMessagePhoto(this.transport, messageSeq);
  }

  /** POST /messages/{seq}/open — open a view-once photo attachment (one-time download). */
  async openViewOncePhoto(messageSeq: number | string): Promise<chatMedia.MessagePhoto> {
    return chatMedia.openViewOncePhoto(this.transport, messageSeq);
  }

  /** POST /chat/delivery — acknowledge delivery for one or more message seqs. */
  async sendDeliveryReceipts(messageSeqs: number[]): Promise<OkResponse> {
    return chatMedia.sendDeliveryReceipts(this.transport, messageSeqs);
  }

  /** POST /rooms/{roomId}/viewed — send read receipts for specific message seqs in a room. */
  async sendReadReceipts(roomId: string, messageSeqs: number[]): Promise<OkResponse> {
    return chatMedia.sendReadReceipts(this.transport, roomId, messageSeqs);
  }

  // ---- Discovery, friends, blasts, music, phone, and account ----

  /** POST /links — remove an existing friend ({ user, action: "remove" }). */
  async removeFriend(userId: string): Promise<OkResponse> {
    return discovery.removeFriend(this.transport, userId);
  }

  /** POST /blasts — send a weekly blast message to selected mutual friends. */
  async sendBlast(options: discovery.SendBlastOptions): Promise<discovery.SendBlastResponse> {
    return discovery.sendBlast(this.transport, options);
  }

  /** POST /music — browse Apollo story music clips (when musicEnabled is true). */
  async browseMusic(): Promise<Record<string, unknown>> {
    return discovery.musicAction(this.transport, "browse");
  }

  /** POST /music — request a preview URL for a music clip. */
  async getMusicPreview(clipId: string): Promise<Record<string, unknown>> {
    return discovery.musicAction(this.transport, "play", clipId);
  }

  /** POST /music — fetch a music clip for story attachment. */
  async fetchMusicClip(clipId: string): Promise<Record<string, unknown>> {
    return discovery.musicAction(this.transport, "fetch", clipId);
  }

  /** GET /phone — check phone verification availability and status. */
  async getPhoneStatus(): Promise<discovery.PhoneStatus> {
    return discovery.getPhoneStatus(this.transport);
  }

  /** POST /phone/start — request an SMS verification code (client-only). */
  async startPhoneVerification(number: string): Promise<OkResponse> {
    return discovery.startPhoneVerification(this.transport, number);
  }

  /** POST /phone/check — verify an SMS code (client-only). */
  async checkPhoneVerification(number: string, code: string): Promise<OkResponse> {
    return discovery.checkPhoneVerification(this.transport, number, code);
  }

  /** POST /phone/match — match up to 5,000 hashed phone numbers (client-only). */
  async matchPhoneHashes(hashes: string[]): Promise<discovery.PhoneMatchResponse> {
    return discovery.matchPhoneHashes(this.transport, hashes);
  }

  /** POST /phone/remove — remove verified phone number from matching (client-only). */
  async removePhoneNumber(): Promise<OkResponse> {
    return discovery.removePhoneNumber(this.transport);
  }

  /** POST /logout — revoke the current session token (client-only). */
  async logout(): Promise<OkResponse> {
    return discovery.logout(this.transport);
  }

  /** DELETE /me — permanently delete the authenticated Apollo account (client-only). */
  async deleteAccount(): Promise<OkResponse> {
    return discovery.deleteAccount(this.transport);
  }
}
