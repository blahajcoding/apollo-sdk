import { rateLimitedServer, type WriteRateLimiter } from "./rate-limit.js";
import fs from "node:fs/promises";
import { readMp4Duration } from "@blahajcoding/apollo-client";
import { prepareVoiceAudio, readVoiceInput, transcribeVoice } from "./audio.js";
import { prepareVideo, readPreviewInput, readVideoInput } from "./video.js";
import { registerApolloExtraMutatingTools, registerApolloExtraReadTools } from "./tools-extra.js";
import { lookupAppleMusicSong, PRIVACY_AUDIENCES, type ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export const PHASE1_READ_ONLY_TOOL_NAMES = [
  "apollo_get_me",
  "apollo_list_chats",
  "apollo_read_chat",
  "apollo_list_sessions",
  "apollo_list_stories",
  "apollo_get_story_viewers",
  "apollo_list_events",
  "apollo_get_profile",
  "apollo_find_user",
  "apollo_list_notifications",
  "apollo_list_notes",
  "apollo_get_story_media",
  "apollo_get_privacy",
  "apollo_get_story_collaborators",
  "apollo_get_story_share_recipients",
  "apollo_preview_group_invite",
  "apollo_get_group_invite_link",
  "apollo_get_group_photo",
  "apollo_list_blocked_users",
  "apollo_list_friend_requests",
  "apollo_get_chat_activity",
  "apollo_get_story_detail",
  "apollo_get_voice_message",
  "apollo_get_video_message",
  "apollo_get_message_photo",
  "apollo_search_gifs",
  "apollo_browse_music",
  "apollo_get_phone_status",
] as const;

export const PHASE2_MUTATING_TOOL_NAMES = [
  "apollo_send_message",
  "apollo_react_message",
  "apollo_unsend_message",
  "apollo_create_story",
  "apollo_reshare_story",
  "apollo_end_session",
  "apollo_sign_out_other_sessions",
  "apollo_delete_story",
  "apollo_add_friend",
  "apollo_accept_friend",
  "apollo_decline_friend",
  "apollo_cancel_friend",
  "apollo_set_profile",
  "apollo_set_bio",
  "apollo_set_note",
  "apollo_vote_note",
  "apollo_vote_poll",
  "apollo_delete_note",
  "apollo_set_privacy",
  "apollo_set_chat_preferences",
  "apollo_set_blasts_muted",
  "apollo_invite_story_collaborators",
  "apollo_remove_story_collaborator",
  "apollo_accept_story_collaboration",
  "apollo_hide_story_collaboration",
  "apollo_send_story",
  "apollo_create_group",
  "apollo_update_group_details",
  "apollo_add_group_member",
  "apollo_leave_group",
  "apollo_set_group_access",
  "apollo_join_group_invite",
  "apollo_pin_chat",
  "apollo_unpin_chat",
  "apollo_mute_chat",
  "apollo_unmute_chat",
  "apollo_mark_chat_unread",
  "apollo_mark_chat_read",
  "apollo_clear_chat",
  "apollo_block_user",
  "apollo_unblock_user",
  "apollo_reply_to_story",
  "apollo_reply_to_note",
  "apollo_edit_message",
  "apollo_set_typing",
  "apollo_mark_story_viewed",
  "apollo_send_voice_message",
  "apollo_send_video_message",
  "apollo_set_notification_read",
  "apollo_mark_notification_opened",
  "apollo_clear_notifications",
  "apollo_pin_story",
  "apollo_set_story_audience",
  "apollo_vote_story",
  "apollo_report_message",
  "apollo_report_story",
  "apollo_report_profile",
  "apollo_report_event",
  "apollo_open_view_once_photo",
  "apollo_send_delivery_receipts",
  "apollo_send_read_receipts",
  "apollo_remove_friend",
  "apollo_send_blast",
] as const;

export const PHASE3_EVENT_TOOL_NAMES = [
  "apollo_create_event",
  "apollo_rsvp_event",
  "apollo_cancel_event",
  "apollo_edit_event",
] as const;

export const ALL_TOOL_NAMES = [
  ...PHASE1_READ_ONLY_TOOL_NAMES,
  ...PHASE2_MUTATING_TOOL_NAMES,
  ...PHASE3_EVENT_TOOL_NAMES,
] as const;

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

async function resolveUserId(
  client: ApolloClient,
  input: { userId?: string; username?: string },
): Promise<string> {
  if (input.userId) return input.userId;
  if (input.username) {
    const clean = input.username.replace(/^@/, "");
    const user = await client.findUser(clean);
    return user.id;
  }
  throw new Error("Provide either userId or username.");
}

async function readFileAsBase64(filePath: string): Promise<string> {
  const bytes = await fs.readFile(filePath);
  return bytes.toString("base64");
}

async function storyToolResult(action: () => Promise<unknown>) {
  try {
    return jsonResult(await action());
  } catch (err) {
    return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
  }
}

/**
 * Registers Phase 1 read-only Apollo Social MCP tools.
 */
export function registerApolloReadTools(server: McpServer, client: ApolloClient): void {
  const readOnlyAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  };

  server.tool(
    "apollo_get_me",
    "Verify the Apollo Social session token and return the authenticated user's profile (GET /me).",
    {},
    readOnlyAnnotations,
    async () => {
      const profile = await client.getMe();
      return jsonResult(profile);
    },
  );

  server.tool(
    "apollo_list_chats",
    "List Apollo Social chat rooms/conversations with unread status, members, and latest message previews (via GET /state with ETag caching).",
    {
      forceRefresh: z
        .boolean()
        .optional()
        .describe("Set true to bypass the cached ETag and fetch a fresh state snapshot."),
    },
    readOnlyAnnotations,
    async ({ forceRefresh }) => {
      const rooms = await client.listRooms({ forceRefresh });
      return jsonResult({ count: rooms.length, rooms });
    },
  );

  server.tool(
    "apollo_read_chat",
    "Read messages in a specific Apollo Social chat room. Fetches latest messages via GET /state (with X-Huddle-Room) and optionally paginates earlier history via POST /rooms/{id}/history.",
    {
      roomId: z.string().min(1).describe("Room UUID (case-insensitive; lowercased automatically)."),
      before: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Optional message sequence number (seq) to load earlier messages before."),
    },
    readOnlyAnnotations,
    async ({ roomId, before }) => {
      if (before !== undefined) {
        const history = await client.getRoomHistory(roomId, { before });
        return jsonResult({ roomId: roomId.toLowerCase(), source: "history", ...history });
      }
      const polled = await client.pollState({ roomId, ignoreCachedEtag: true });
      const state = polled.kind === "updated" ? polled.state : client.getCachedState();
      const targetId = roomId.toLowerCase();
      const room = state?.rooms.find((r) => r.id.toLowerCase() === targetId) ?? null;
      return jsonResult({
        roomId: targetId,
        source: "state",
        found: room !== null,
        room,
      });
    },
  );

  server.tool(
    "apollo_list_sessions",
    "List signed-in Apollo sessions (GET /sessions). Returns { currentExpires, sessions, more }. This account's live list was empty, so session item fields are from the iOS decoder: id, expires, admin. Does not sign any session out.",
    {},
    readOnlyAnnotations,
    async () => jsonResult(await client.listSessions()),
  );

  server.tool(
    "apollo_list_stories",
    "List active Apollo Social stories (author, text, poll, viewed status, view count) via GET /state. Story state usually omits poll tallies; set includePollResults to fetch them without voting.",
    {
      forceRefresh: z
        .boolean()
        .optional()
        .describe("Set true to bypass the cached ETag and fetch a fresh state snapshot."),
      includePollResults: z
        .boolean()
        .optional()
        .describe("Set true to fetch poll results into each story's poll without voting (one extra request per poll)."),
    },
    readOnlyAnnotations,
    async ({ forceRefresh, includePollResults }) => {
      const stories = await client.listStories({ forceRefresh });
      if (includePollResults) {
        const enriched = [...stories];
        const indexes = enriched.flatMap((story, index) => (story.poll ? [index] : []));
        let next = 0;
        const failures = new Map<number, { storyId: string; error: string }>();
        await Promise.all(
          Array.from({ length: Math.min(5, indexes.length) }, async () => {
            while (next < indexes.length) {
              const index = indexes[next++]!;
              const story = enriched[index]!;
              try {
                const result = await client.getPollResults(story.id);
                enriched[index] = { ...story, poll: { ...story.poll, ...result } };
              } catch (err) {
                // A story may expire or become unavailable between the two requests.
                failures.set(index, {
                  storyId: story.id,
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          }),
        );
        const pollResultsErrors = [...failures.entries()].sort(([a], [b]) => a - b).map(([, value]) => value);
        return jsonResult({
          count: enriched.length,
          stories: enriched,
          ...(pollResultsErrors.length > 0 ? { pollResultsErrors } : {}),
        });
      }
      return jsonResult({ count: stories.length, stories });
    },
  );

  server.tool(
    "apollo_get_story_viewers",
    "List users who viewed one of your Apollo Social stories (GET /stories/{storyId}/viewers).",
    {
      storyId: z.string().min(1).describe("Story ID."),
    },
    readOnlyAnnotations,
    async ({ storyId }) => {
      const viewers = await client.getStoryViewers(storyId);
      return jsonResult({ storyId, ...viewers });
    },
  );

  server.tool(
    "apollo_list_events",
    "List Apollo Social meetups/events, locations, dates, and RSVP status via GET /state.",
    {
      forceRefresh: z
        .boolean()
        .optional()
        .describe("Set true to bypass the cached ETag and fetch a fresh state snapshot."),
    },
    readOnlyAnnotations,
    async ({ forceRefresh }) => {
      const events = await client.listEvents({ forceRefresh });
      return jsonResult({ count: events.length, events });
    },
  );

  server.tool(
    "apollo_get_profile",
    "Fetch a member's full Apollo Social profile including bio, friend count, pinned stories, and privacy settings (GET /profiles/{userId}).",
    {
      userId: z.string().min(1).describe("Target user ID."),
    },
    readOnlyAnnotations,
    async ({ userId }) => {
      const profile = await client.getProfile(userId);
      return jsonResult(profile);
    },
  );

  server.tool(
    "apollo_find_user",
    "Look up an Apollo Social user by exact username (POST /find) or search public discovery (POST /discover).",
    {
      username: z
        .string()
        .min(1)
        .optional()
        .describe("Exact username to look up via POST /find."),
      query: z
        .string()
        .optional()
        .describe("Discovery search query via POST /discover (used when username is not provided)."),
      cursor: z
        .string()
        .optional()
        .describe("Pagination cursor returned by a previous discovery search."),
    },
    readOnlyAnnotations,
    async ({ username, query, cursor }) => {
      if (username) {
        const user = await client.findUser(username);
        return jsonResult({ mode: "find", user });
      }
      const results = await client.discoverUsers({ query, cursor });
      return jsonResult({ mode: "discover", ...results });
    },
  );

  server.tool(
    "apollo_list_notifications",
    "Fetch paginated Apollo Social notification history (POST /notifications/history).",
    {
      newFirst: z.boolean().optional().describe("Sort newest notifications first."),
      before: z
        .union([z.string(), z.number()])
        .optional()
        .describe("Cursor timestamp/id to paginate older notifications."),
      skip: z
        .union([z.number().int().nonnegative(), z.array(z.union([z.string(), z.number()]))])
        .optional()
        .describe("cursor.skip from the previous response, unchanged (a list or a number)."),
    },
    readOnlyAnnotations,
    async ({ newFirst, before, skip }) => {
      const history = await client.listNotifications({ newFirst, before, skip });
      return jsonResult(history);
    },
  );

  server.tool(
    "apollo_list_notes",
    "List your own and your friends' active Apollo Social notes via GET /state. Each note has an id, owner, text, expiration (Unix seconds), score, and your vote.",
    {
      forceRefresh: z
        .boolean()
        .optional()
        .describe("Set true to bypass the cached ETag and fetch a fresh state snapshot."),
    },
    readOnlyAnnotations,
    async ({ forceRefresh }) => {
      const notes = await client.listNotes({ forceRefresh });
      return jsonResult({ count: notes.length, notes });
    },
  );

  server.tool(
    "apollo_get_story_media",
    "Fetch an Apollo Social story's photo or video. Video stories return the full video, or a still image if thumbnailOnly is true. Returns metadata plus inline MCP content: images as base64 image content, videos as a base64 embedded resource. No files are written.",
    {
      storyId: z.string().min(1).describe("Story ID (from apollo_list_stories)."),
      thumbnailOnly: z
        .boolean()
        .optional()
        .describe("Set true to return the still image of a video story instead of the full video. Photo stories return their photo."),
    },
    readOnlyAnnotations,
    async ({ storyId, thumbnailOnly }) => {
      try {
        const media = await client.getStoryMedia(storyId, { thumbnailOnly: thumbnailOnly === true });
        const size = media.data.byteLength;
        if (size > 20 * 1024 * 1024) {
          throw new Error(
            "Story media is larger than the MCP limit of 20 MiB. Use thumbnailOnly to get a still image, or use the SDK to download the full media.",
          );
        }
        const base64 = Buffer.from(media.data.buffer, media.data.byteOffset, media.data.byteLength).toString("base64");
        const metadata = {
          type: "text" as const,
          text: JSON.stringify(
            { storyId, contentType: media.contentType, extension: media.extension, size },
            null,
            2,
          ),
        };
        if (media.contentType.startsWith("image/")) {
          return {
            content: [metadata, { type: "image" as const, data: base64, mimeType: media.contentType }],
          };
        }
        return {
          content: [
            metadata,
            {
              type: "resource" as const,
              resource: {
                uri: "apollo://stories/" + encodeURIComponent(storyId) + "." + media.extension,
                mimeType: media.contentType,
                blob: base64,
              },
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.tool(
    "apollo_get_privacy",
    "Read your Apollo Social profile privacy, chat preferences (typing indicators and read receipts), and blasts muted setting via GET /state.",
    {},
    readOnlyAnnotations,
    async () => {
      const result = await client.pollState({ ignoreCachedEtag: true });
      if (result.kind !== "updated") {
        throw new Error("GET /state did not return current privacy settings.");
      }
      const state = result.state;
      return jsonResult({
        profilePrivacy: state.profilePrivacy ?? null,
        chatActivity: state.chatActivity ?? null,
        blastsMuted: state.blast?.muted ?? null,
      });
    },
  );
  server.tool(
    "apollo_get_story_collaborators",
    "List friends who can be invited to collaborate on your Apollo Social story, and the collaboration invitations already sent. Accepted collaborators are in the story's collaborators field.",
    { storyId: z.string().min(1).describe("Your story UUID.") },
    readOnlyAnnotations,
    async ({ storyId }) => storyToolResult(() => client.getStoryCollaborators(storyId)),
  );

  server.tool(
    "apollo_get_story_share_recipients",
    "List friends an Apollo Social story can be sent to, and the friends it has already been sent to.",
    { storyId: z.string().min(1).describe("Story UUID.") },
    readOnlyAnnotations,
    async ({ storyId }) => storyToolResult(() => client.getStoryShareRecipients(storyId)),
  );

  server.tool(
    "apollo_preview_group_invite",
    "Preview an Apollo group invitation without joining. Accepts a bare invitation UUID, an https link whose fragment is the UUID, or friends://group/<uuid>. Returns { name, count, member }.",
    { link: z.string().min(1).describe("Invitation link or UUID. Include the part after #.") },
    readOnlyAnnotations,
    async ({ link }) => storyToolResult(() => client.previewGroupInvite(link)),
  );

  server.tool(
    "apollo_get_group_invite_link",
    "Read a group's invitation link with GET /rooms/{roomId}/invite. Private groups and unavailable links return an error.",
    { roomId: z.string().min(1).describe("Group room UUID.") },
    readOnlyAnnotations,
    async ({ roomId }) => storyToolResult(() => client.getGroupInviteLink(roomId)),
  );

  server.tool(
    "apollo_get_group_photo",
    "Download a group's custom photo with GET /rooms/{roomId}/photo. Returns the content type, size, and base64 data.",
    { roomId: z.string().min(1).describe("Group room UUID.") },
    readOnlyAnnotations,
    async ({ roomId }) => storyToolResult(async () => {
      const photo = await client.getGroupPhoto(roomId);
      return {
        roomId,
        contentType: photo.contentType,
        bytes: photo.data.byteLength,
        base64: Buffer.from(photo.data).toString("base64"),
      };
    }),
  );

  server.tool(
    "apollo_list_blocked_users",
    "List the Apollo Social users you have blocked (GET /state, blocked array).",
    {},
    readOnlyAnnotations,
    async () => storyToolResult(async () => ({ blocked: await client.listBlockedUsers() })),
  );

  server.tool(
    "apollo_list_friend_requests",
    "List pending Apollo Social friend requests (GET /state, incoming and outgoing arrays). Returns { incoming, outgoing }, each entry { userId, username, name, created? }. created is included when available; for incoming requests it may come from the matching request notification (Unix seconds). Use userId with apollo_accept_friend or apollo_decline_friend.",
    {
      forceRefresh: z.boolean().optional().describe("Set true to bypass the cached ETag and fetch a fresh state snapshot."),
    },
    readOnlyAnnotations,
    async ({ forceRefresh }) => storyToolResult(() => client.listFriendRequests({ forceRefresh })),
  );

  server.tool(
    "apollo_get_chat_activity",
    "Read live activity for an Apollo chat (GET /rooms/{roomId}/activity): latest seq, who is typing, revision, pulse, and per-user delivery statuses.",
    { roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats.") },
    readOnlyAnnotations,
    async ({ roomId }) => storyToolResult(() => client.getChatActivity(roomId)),
  );

  server.tool(
    "apollo_get_story_detail",
    "Read an Apollo story's metadata (POST /stories/{storyId}/detail). Works for text stories, where GET /stories/{storyId} returns 404 'Image unavailable.'. Pass message (the chat message seq) when opening a story card from a chat.",
    {
      storyId: z.string().min(1).describe("Story UUID, for example message.storyCard.id."),
      message: z.number().int().positive().optional().describe("Optional seq of the chat message whose storyCard points at this story."),
    },
    readOnlyAnnotations,
    async ({ storyId, message }) => storyToolResult(() => client.getStoryDetail(storyId, message === undefined ? {} : { message })),
  );
  server.tool(
    "apollo_get_voice_message",
    "Fetch an Apollo voice message (GET /messages/{seq}/voice). Returns metadata with voiceDuration and the audio inline as base64 audio content. Set transcribe to true for a local transcript.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).describe("Seq of the voice message."),
      roomId: z.string().min(1).optional().describe("Optional room UUID containing the message, used to look up voiceDuration."),
      transcribe: z.boolean().optional().describe("Transcribe the audio locally on the MCP server. Default false."),
    },
    readOnlyAnnotations,
    async ({ messageSeq, roomId, transcribe }) => {
      try {
        const media = await client.getVoiceMessage(messageSeq);
        if (media.data.byteLength > 20 * 1024 * 1024) {
          throw new Error("Voice message is larger than the MCP limit of 20 MiB. Use the SDK to download it.");
        }
        let voiceDuration: number | undefined;
        try {
          voiceDuration = await client.getVoiceMessageDuration(messageSeq, roomId);
        } catch {
          // The audio itself was downloaded; fall back to the duration stored in the container.
        }
        voiceDuration ??= readMp4Duration(media.data);
        const metadata: Record<string, unknown> = {
          messageSeq: Number(messageSeq),
          contentType: media.contentType,
          mimeType: media.contentType,
          extension: "m4a",
          size: media.data.byteLength,
          voiceDuration: voiceDuration ?? null,
        };
        if (transcribe) {
          try {
            Object.assign(metadata, await transcribeVoice(media.data));
          } catch (err) {
            metadata.transcriptionError = err instanceof Error ? err.message : String(err);
          }
        }
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(metadata, null, 2) },
            {
              type: "audio" as const,
              data: Buffer.from(media.data.buffer, media.data.byteOffset, media.data.byteLength).toString("base64"),
              mimeType: media.contentType,
            },
          ],
        };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );
  server.tool(
    "apollo_get_video_message",
    "Download an Apollo chat video (GET /messages/{seq}/video). Returns metadata and the MP4 inline as an embedded binary resource.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).describe("Seq of the video message."),
    },
    readOnlyAnnotations,
    async ({ messageSeq }) => {
      try {
        const media = await client.getVideoMessage(messageSeq);
        const data = Buffer.from(media.data);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ messageSeq: Number(messageSeq), contentType: media.contentType, size: data.length }, null, 2),
            },
            {
              type: "resource" as const,
              resource: {
                uri: "apollo://messages/" + messageSeq + "/video.mp4",
                mimeType: media.contentType,
                blob: data.toString("base64"),
              },
            },
          ],
        };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );

  registerApolloExtraReadTools(server, client);
}

/**
 * Registers Phase 2 mutating Apollo Social MCP tools (messaging, stories, friends, profile).
 */
/** Registers every write tool behind the process-wide write rate limiter. */
export function registerApolloMutatingTools(
  server: McpServer,
  client: ApolloClient,
  limiter?: WriteRateLimiter,
): void {
  registerUnlimitedMutatingTools(rateLimitedServer(server, client, limiter), client);
}

function registerUnlimitedMutatingTools(server: McpServer, client: ApolloClient): void {
  const writeAnnotations = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  };

  const destructiveAnnotations = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  };

  server.tool(
    "apollo_send_message",
    "Send a message to an Apollo Social chat room (POST /rooms/{roomId}). If roomId is omitted, opens/creates a DM room via POST /rooms using userId or username.",
    {
      roomId: z.string().min(1).optional().describe("Target room UUID. Optional if userId or username is provided."),
      userId: z.string().min(1).optional().describe("Recipient user ID (used to open a DM room via POST /rooms when roomId is omitted)."),
      username: z.string().min(1).optional().describe("Recipient username (resolved via POST /find when roomId and userId are omitted)."),
      text: z.string().optional().describe("Message text body."),
      photoPath: z.string().min(1).optional().describe("Optional local JPEG file path to attach as a chat photo."),
      photoBase64: z.string().min(1).optional().describe("Optional base64-encoded JPEG to attach as a chat photo."),
      snap: z.boolean().optional().describe("When true with photoPath/photoBase64, sends the image as a view-once photo (snap)."),
      snapPath: z.string().min(1).optional().describe("Optional local JPEG file path to attach as a view-once photo (snap)."),
      snapBase64: z.string().min(1).optional().describe("Optional base64-encoded JPEG to attach as a view-once photo (snap)."),
      gifID: z.string().min(1).optional().describe("Optional GIF ID (Giphy ID or built-in Noto emoji ID such as 'noto:1f525')."),
      replyTo: z.number().int().positive().optional().describe("Optional message seq to reply to (wire key: replyTo)."),
      mentions: z
        .array(
          z.object({
            id: z.string().min(1),
            username: z.string().min(1),
          }),
        )
        .optional()
        .describe("Optional @mention spans referencing users in text."),
      clientID: z.string().min(1).optional().describe("Optional idempotency UUID (auto-generated if omitted)."),
      autoRead: z.boolean().optional().describe("Mark room read automatically (default true)."),
      requestReceipts: z.boolean().optional().describe("Request delivery/read receipts (default true)."),
    },
    writeAnnotations,
    async ({ roomId, userId, username, text, photoPath, photoBase64, snap, snapPath, snapBase64, gifID, replyTo, mentions, clientID, autoRead, requestReceipts }) => {
      let targetRoomId: string;
      if (roomId) {
        targetRoomId = roomId;
      } else {
        const recipientId = await resolveUserId(client, { userId, username });
        const created = await client.createRoom([recipientId]);
        if (typeof created.id !== "string") {
          throw new Error("POST /rooms did not return a room id.");
        }
        targetRoomId = created.id;
      }

      const rawPhoto = photoBase64 ?? (photoPath ? await readFileAsBase64(photoPath) : undefined);
      const rawSnap = snapBase64 ?? (snapPath ? await readFileAsBase64(snapPath) : undefined);
      const photo = snap ? undefined : rawPhoto;
      const snapPayload = rawSnap ?? (snap ? rawPhoto : undefined);
      if (snap && !snapPayload) {
        throw new Error("snap=true requires photoPath, photoBase64, snapPath, or snapBase64.");
      }
      const reply = await client.sendMessage(targetRoomId, {
        text,
        photo,
        snap: snapPayload,
        gifID,
        replyTo,
        mentions,
        clientID,
        autoRead,
        requestReceipts,
      });
      return jsonResult({ roomId: targetRoomId.toLowerCase(), ...reply });
    },
  );

  server.tool(
    "apollo_react_message",
    "Add, change, or clear an emoji reaction on an Apollo Social message (POST /messages/{seq}/reaction).",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().min(1)]).describe("Message sequence number (seq)."),
      reaction: z.string().describe("Emoji reaction (e.g. '👍'), or empty string '' to clear your reaction."),
    },
    writeAnnotations,
    async ({ messageSeq, reaction }) => {
      const reply = await client.reactMessage(messageSeq, reaction);
      return jsonResult({ messageSeq, reaction, ...reply });
    },
  );

  server.tool(
    "apollo_unsend_message",
    "Unsend/delete a message you previously sent (POST /messages/{seq}/unsend).",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().min(1)]).describe("Message sequence number (seq) to unsend."),
    },
    destructiveAnnotations,
    async ({ messageSeq }) => {
      const reply = await client.unsendMessage(messageSeq);
      return jsonResult({ messageSeq, ...reply });
    },
  );

  server.tool(
    "apollo_create_story",
    "Publish a photo, text, or video story on Apollo Social (POST /stories), optionally with an interactive poll and/or an Apple Music song mention. A video story sends base64 finalized H.264 MP4 in video and a JPEG preview in photo, and is limited to 10 seconds and 5,000,000 bytes.",
    {
      photoPath: z.string().min(1).optional().describe("Local path to a JPEG image to upload as base64 photo."),
      photoBase64: z.string().min(1).optional().describe("Raw base64-encoded JPEG image (alternative to photoPath). For a video story this is the JPEG preview."),
      videoBase64: z.string().min(1).optional().describe("Optional base64 story video. Requires a JPEG preview in photoBase64 or photoPath, unless ffmpeg can generate one."),
      videoPath: z.string().min(1).optional().describe("Optional path to a story video on the MCP server machine."),
      text: z.string().optional().describe("Story caption or text-only story content."),
      isPublic: z.boolean().optional().describe("True for a public story; false (default) for friends-only."),
      clientID: z.string().min(1).optional().describe("Optional client idempotency UUID."),
      overlayText: z.string().optional().describe("Optional overlay text."),
      notifyTags: z.array(z.string()).optional().describe("Optional user IDs to notify/tag."),
      poll: z
        .object({
          question: z.string().min(1).describe("Poll question text."),
          options: z.array(z.string().min(1)).min(2).max(4).describe("2 to 4 answer options."),
          x: z.number().optional().describe("Normalized X center (default 0.5)."),
          y: z.number().optional().describe("Normalized Y center (default 0.5)."),
          scale: z.number().optional().describe("Sticker scale (default 1.0)."),
          rotation: z.number().optional().describe("Sticker rotation (default 0)."),
          aspect: z.number().optional().describe("Sticker aspect ratio (default 0.75)."),
        })
        .optional()
        .describe("Optional interactive poll sticker attached to the story."),
      songLink: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Optional Apple Music song URL (e.g. https://music.apple.com/us/song/... or .../album/...?i=<trackId>) or canonical apple:<cc>:<trackId>. Normalized to apple:<cc>:<trackId>.",
        ),
      verifySong: z
        .boolean()
        .optional()
        .describe("If true and songLink is provided, also look up trackName/artistName via https://itunes.apple.com/lookup and include it in the tool response."),
    },
    writeAnnotations,
    async ({ photoPath, photoBase64, videoBase64, videoPath, text, isPublic, clientID, overlayText, notifyTags, poll, songLink, verifySong }) => {
      let photo = photoPath ? await readFileAsBase64(photoPath) : photoBase64;
      let video: Buffer | undefined;
      if (videoBase64 !== undefined || videoPath !== undefined) {
        const input = await readVideoInput({
          ...(videoBase64 !== undefined ? { videoBase64 } : {}),
          ...(videoPath !== undefined ? { videoPath } : {}),
        });
        const previewInput = photo ? Buffer.from(photo, "base64") : undefined;
        const prepared = await prepareVideo(input, "story", previewInput);
        video = prepared.video;
        photo = prepared.preview.toString("base64");
      }
      const resolvedSong = songLink && verifySong ? await lookupAppleMusicSong(songLink) : undefined;
      const created = await client.createStory({
        photo,
        ...(video !== undefined ? { video } : {}),
        text,
        isPublic,
        clientID,
        overlayText,
        notifyTags,
        poll,
        songLink: resolvedSong?.songLink ?? songLink,
      });
      return jsonResult(resolvedSong ? { ...created, song: resolvedSong } : created);
    },
  );

  server.tool(
    "apollo_reshare_story",
    "Add someone's story to your story (POST /story-reshares { original, text, public, clientID }). text is the caption and is sent as an empty string when omitted. public is the audience and is required. The new story has image 0 and video 0, and embed is the original. It ends when the original ends. Returns { id, created, isPublic, mentions }. This creates a real story visible to the chosen audience.",
    {
      original: z.string().min(1).describe("Original story UUID to add to your story."),
      text: z.string().optional().describe("Optional caption. Sent as an empty string when omitted."),
      public: z.boolean().describe("Audience of the new story. true is public, false is friends. The iOS label is \"Same audience\"."),
      clientID: z.string().min(1).optional().describe("Optional idempotency UUID. Generated when omitted."),
    },
    writeAnnotations,
    async ({ original, text, public: isPublic, clientID }) =>
      jsonResult(await client.reshareStory({
        original,
        public: isPublic,
        ...(text !== undefined ? { text } : {}),
        ...(clientID !== undefined ? { clientID } : {}),
      })),
  );

  server.tool(
    "apollo_end_session",
    "Signs a device out of Apollo: ends the one Apollo session given by sessionId (POST /sessions/end { id }). That device will have to sign in again. Get the id from apollo_list_sessions. Only call this when the user explicitly asks to sign that session out. Signing out every session including the current one ({ all: true }) is client-only and is not available through MCP. Built from the iOS app; not verified live.",
    {
      sessionId: z.string().trim().min(1).describe("Id of the other Apollo session to sign out, from apollo_list_sessions."),
    },
    destructiveAnnotations,
    async (args) => {
      if (!args || Object.keys(args).some((k) => k !== "sessionId")) {
        throw new Error("apollo_end_session accepts only sessionId. Signing out all sessions is client-only.");
      }
      const result = await client.endSessions({ id: args.sessionId });
      return jsonResult({ sessionId: args.sessionId, response: result, message: "The requested Apollo session was signed out." });
    },
  );

  server.tool(
    "apollo_sign_out_other_sessions",
    "Signs devices out of Apollo: ends every other Apollo session, including sessions not shown by apollo_list_sessions, while keeping this client's current session (POST /sessions/end { others: true }). Those devices will have to sign in again. Only call this when the user explicitly asks to sign out all other sessions. Signing out every session including the current one ({ all: true }) is client-only and is not available through MCP, because it would revoke the server's own token. Built from the iOS app; not verified live.",
    {},
    destructiveAnnotations,
    async (args) => {
      if (args && Object.keys(args).length > 0) {
        throw new Error("apollo_sign_out_other_sessions accepts no arguments. Signing out all sessions is client-only.");
      }
      const result = await client.endSessions({ others: true });
      return jsonResult({ response: result, message: "All other Apollo sessions were signed out." });
    },
  );

  server.tool(
    "apollo_delete_story",
    "Delete one of your published Apollo Social stories (POST /stories/{storyId} with { action: 'delete' }).",
    {
      storyId: z.string().min(1).describe("Story UUID to delete."),
    },
    destructiveAnnotations,
    async ({ storyId }) => {
      const result = await client.deleteStory(storyId);
      return jsonResult({ storyId, ...result });
    },
  );

  server.tool(
    "apollo_add_friend",
    "Send a friend request to an Apollo Social user by userId or username (POST /links { user, action: 'request' }).",
    {
      userId: z.string().min(1).optional().describe("Target user UUID."),
      username: z.string().min(1).optional().describe("Target username (resolved via POST /find if userId is omitted)."),
    },
    writeAnnotations,
    async ({ userId, username }) => {
      const targetId = await resolveUserId(client, { userId, username });
      const result = await client.addFriend(targetId);
      return jsonResult({ userId: targetId, action: "request", ...result });
    },
  );

  server.tool(
    "apollo_accept_friend",
    "Accept an incoming friend request by userId or username (POST /links { user, action: 'accept' }).",
    {
      userId: z.string().min(1).optional().describe("Requester user UUID."),
      username: z.string().min(1).optional().describe("Requester username (resolved via POST /find if userId is omitted)."),
    },
    writeAnnotations,
    async ({ userId, username }) => {
      const targetId = await resolveUserId(client, { userId, username });
      const result = await client.acceptFriend(targetId);
      return jsonResult({ userId: targetId, action: "accept", ...result });
    },
  );

  server.tool(
    "apollo_decline_friend",
    "Decline an incoming friend request by userId or username (POST /links { user, action: 'remove' }).",
    {
      userId: z.string().min(1).optional().describe("Requester user UUID."),
      username: z.string().min(1).optional().describe("Requester username (resolved via POST /find if userId is omitted)."),
    },
    destructiveAnnotations,
    async ({ userId, username }) => {
      const targetId = await resolveUserId(client, { userId, username });
      const result = await client.declineFriend(targetId);
      return jsonResult({ userId: targetId, action: "remove", ...result });
    },
  );

  server.tool(
    "apollo_cancel_friend",
    "Cancel an outgoing friend request or remove an existing friend by userId or username (POST /links { user, action: 'remove' }).",
    {
      userId: z.string().min(1).optional().describe("Target user UUID."),
      username: z.string().min(1).optional().describe("Target username (resolved via POST /find if userId is omitted)."),
    },
    destructiveAnnotations,
    async ({ userId, username }) => {
      const targetId = await resolveUserId(client, { userId, username });
      const result = await client.cancelFriend(targetId);
      return jsonResult({ userId: targetId, action: "remove", ...result });
    },
  );

  server.tool(
    "apollo_set_profile",
    "Update your Apollo Social profile name, username, birthday (YYYY-MM-DD, adult DOB), and/or avatar image via PUT /me.",
    {
      name: z.string().min(1).optional().describe("Display name (defaults to current profile name if omitted)."),
      username: z.string().min(1).optional().describe("Username handle without @ (defaults to current username if omitted)."),
      birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Birthday in YYYY-MM-DD format (adult DOB required by server; defaults to current birthday if omitted)."),
      avatarPath: z.string().min(1).optional().describe("Local path to a JPEG avatar image (~512px / <= ~30KB recommended; base64-encoded into `avatar`)."),
    },
    writeAnnotations,
    async ({ name, username, birthday, avatarPath }) => {
      const avatar = avatarPath ? await readFileAsBase64(avatarPath) : undefined;
      const profile = await client.setProfile({
        name,
        username: username?.replace(/^@/, ""),
        birthday,
        avatar,
      });
      return jsonResult(profile);
    },
  );

  server.tool(
    "apollo_set_bio",
    "Set or clear your Apollo Social profile bio via POST /me/bio. @username mentions are parsed by the server. Returns { ok, bioMentions }.",
    {
      bio: z.string().describe("New profile bio. Include @username to mention users. Pass an empty string (\"\") to clear the bio."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ bio }) => {
      const result = await client.setBio(bio);
      return jsonResult({ ok: result.ok, bioMentions: result.bioMentions });
    },
  );

  server.tool(
    "apollo_set_note",
    "Publish your Apollo Social note (1–60 characters) via POST /me/note. The note expires after about 24 hours or can be removed earlier with apollo_delete_note. If a note already exists, this returns an error; delete the existing note first or wait for it to expire.",
    {
      text: z
        .string()
        .min(1)
        .max(60, "Write a note of up to 60 characters.")
        .refine((value) => value.trim().length > 0, {
          message: "Write a non-empty note of up to 60 characters.",
        })
        .describe("Note text, 1–60 characters. Cannot be empty."),
    },
    writeAnnotations,
    async ({ text }) => {
      try {
        const note = await client.setNote(text);
        return jsonResult({ note });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.tool(
    "apollo_vote_note",
    "Vote on another user's Apollo Social note via POST /notes/{noteId}/vote. vote 1 = upvote (verified). -1 = downvote and 0 = clear your vote; both -1 and 0 are inferred and unverified. You cannot vote on your own note.",
    {
      noteId: z.string().min(1).describe("Note ID (from apollo_list_notes)."),
      vote: z
        .union([z.literal(1), z.literal(-1), z.literal(0)])
        .describe("1 = upvote (verified). -1 = downvote (unverified). 0 = clear vote (unverified). Only 1 is confirmed."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ noteId, vote }) => {
      try {
        const result = await client.voteNote(noteId, vote);
        return jsonResult({ noteId, ...result });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.tool(
    "apollo_vote_poll",
    "Vote on another user's Apollo Social story poll via POST /stories/{storyId}/poll. Returns the current results: closed, choice, and counts. You cannot vote in your own poll.",
    {
      storyId: z.string().min(1).describe("Story ID of a story with a poll (from apollo_list_stories)."),
      choice: z
        .number()
        .int()
        .min(0)
        .max(3)
        .describe("Zero-based index of the poll option (0 is the first option)."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ storyId, choice }) => {
      try {
        const result = await client.votePoll(storyId, choice);
        return jsonResult({ storyId, ...result });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.tool(
    "apollo_delete_note",
    "Delete your own Apollo Social note via POST /me/note { remove: noteId }. Returns { ok: true }.",
    {
      noteId: z
        .string()
        .min(1)
        .refine((value) => value.trim().length > 0, { message: "Provide a non-empty noteId." })
        .describe("ID of your own note (from apollo_list_notes)."),
    },
    destructiveAnnotations,
    async ({ noteId }) => {
      try {
        const result = await client.deleteNote(noteId);
        return jsonResult({ noteId, ...result });
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.tool(
    "apollo_set_privacy",
    "Change your Apollo Social profile privacy. Only the provided fields change; all other fields keep their current values.",
    {
      age: z.enum(PRIVACY_AUDIENCES).optional().describe("Who can see your age: everyone, friends, or nobody (only you)."),
      bio: z.enum(PRIVACY_AUDIENCES).optional().describe("Who can read your bio: everyone, friends, or nobody (only you)."),
      friendCount: z.enum(PRIVACY_AUDIENCES).optional().describe("Who can see your friend count: everyone, friends, or nobody (only you)."),
      messages: z.enum(PRIVACY_AUDIENCES).optional().describe("Who can message you: everyone, friends, or nobody."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ age, bio, friendCount, messages }) => {
      try {
        if (age === undefined && bio === undefined && friendCount === undefined && messages === undefined) {
          throw new Error("Provide at least one privacy setting to change.");
        }
        return jsonResult({ profilePrivacy: await client.setPrivacy({ age, bio, friendCount, messages }) });
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );

  server.tool(
    "apollo_set_chat_preferences",
    "Change your Apollo Social typing indicator and read receipt preferences. Omitted fields keep their current values.",
    {
      typing: z.boolean().optional().describe("Enable or disable typing indicators."),
      receipts: z.boolean().optional().describe("Enable or disable read receipts."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ typing, receipts }) => {
      try {
        if (typing === undefined && receipts === undefined) {
          throw new Error("Provide at least one chat preference to change.");
        }
        return jsonResult({ chatActivity: await client.setChatPreferences({ typing, receipts }) });
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );

  server.tool(
    "apollo_set_blasts_muted",
    "Mute or unmute Apollo Social blasts.",
    {
      muted: z.boolean().describe("true to mute blasts; false to unmute them."),
    },
    { ...writeAnnotations, idempotentHint: true },
    async ({ muted }) => {
      try {
        return jsonResult({ blastsMuted: await client.setBlastsMuted(muted) });
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );

  server.tool(
    "apollo_invite_story_collaborators",
    "Invite specific friends to collaborate on one of your existing Apollo Social stories. Sends each friend a chat message. Only invite friends who can see the original story; this does not change its audience. Up to 10 invitations per story.",
    {
      storyId: z.string().min(1).describe("Your story UUID."),
      userIds: z.array(z.string().min(1)).min(1).max(10).describe("User IDs from apollo_get_story_collaborators or apollo_find_user."),
    },
    writeAnnotations,
    async ({ storyId, userIds }) => storyToolResult(() => client.inviteStoryCollaborators(storyId, userIds)),
  );

  server.tool(
    "apollo_remove_story_collaborator",
    "Withdraw a collaboration invitation or remove a collaborator from your Apollo Social story. The original chat message remains; unsend it separately with apollo_unsend_message if needed.",
    {
      storyId: z.string().min(1).describe("Your story UUID."),
      userId: z.string().min(1).describe("User ID of the invited friend or collaborator."),
    },
    destructiveAnnotations,
    async ({ storyId, userId }) => storyToolResult(() => client.removeStoryCollaborator(storyId, userId)),
  );

  server.tool(
    "apollo_accept_story_collaboration",
    "Accept a collaboration invitation received in chat and show the story on your profile. Use the story ID from the chat message's storyCard. Not verified live.",
    { storyId: z.string().min(1).describe("Story UUID from the invitation's storyCard.id.") },
    writeAnnotations,
    async ({ storyId }) => storyToolResult(() => client.acceptStoryCollaboration(storyId)),
  );

  server.tool(
    "apollo_hide_story_collaboration",
    "Remove a collaborative Apollo Social story from your profile. Not verified live.",
    { storyId: z.string().min(1).describe("Collaborative story UUID.") },
    destructiveAnnotations,
    async ({ storyId }) => storyToolResult(() => client.hideStoryCollaboration(storyId)),
  );

  server.tool(
    "apollo_send_story",
    "Send an existing Apollo Social story to specific friends as separate chat messages. This does not invite them to collaborate or change the story's audience.",
    {
      storyId: z.string().min(1).describe("Story UUID."),
      userIds: z.array(z.string().min(1)).min(1).describe("User IDs from apollo_get_story_share_recipients or apollo_find_user."),
    },
    writeAnnotations,
    async ({ storyId, userIds }) => storyToolResult(() => client.sendStory(storyId, userIds)),
  );


  server.tool(
    "apollo_create_group",
    "Create an Apollo group chat with at least two other accepted friends (POST /rooms { members }). One member opens the existing direct chat instead.",
    { members: z.array(z.string().min(1)).min(2).describe("At least two accepted friend user IDs.") },
    writeAnnotations,
    async ({ members }) => storyToolResult(() => client.createGroup(members)),
  );

  server.tool(
    "apollo_update_group_details",
    "Rename a group or change its photo (POST /rooms/{roomId}/details). Only the creator can edit. Pass the current group.revision. An empty name shows member names.",
    {
      roomId: z.string().min(1).describe("Group room UUID."),
      revision: z.number().int().nonnegative().describe("Current group.revision from GET /state."),
      name: z.string().max(50).optional().describe("New group name, up to 50 characters. Empty string clears the custom name."),
      photo: z.string().min(1).optional().describe("Base64 image for the group photo."),
      removePhoto: z.boolean().optional().describe("Set true to remove the custom photo."),
    },
    writeAnnotations,
    async ({ roomId, revision, name, photo, removePhoto }) =>
      storyToolResult(() => client.updateGroupDetails(roomId, { revision, name, photo, removePhoto })),
  );

  server.tool(
    "apollo_add_group_member",
    "Add one accepted friend to an open public group (POST /rooms/{roomId}/add { friend }).",
    {
      roomId: z.string().min(1).describe("Group room UUID."),
      friendId: z.string().min(1).describe("Accepted friend user ID."),
    },
    writeAnnotations,
    async ({ roomId, friendId }) => storyToolResult(() => client.addGroupMember(roomId, friendId)),
  );

  server.tool(
    "apollo_leave_group",
    "Leave an Apollo group (POST /rooms/{roomId}/leave).",
    { roomId: z.string().min(1).describe("Group room UUID.") },
    destructiveAnnotations,
    async ({ roomId }) => storyToolResult(() => client.leaveGroup(roomId)),
  );

  server.tool(
    "apollo_set_group_access",
    "Change group access (POST /rooms/{roomId}/access { mode, revision }). open makes the group public, close makes it private, replace resets the invite link. Only the creator can change access.",
    {
      roomId: z.string().min(1).describe("Group room UUID."),
      mode: z.enum(["open", "close", "replace"]).describe("open = public, close = private, replace = reset invite link."),
      revision: z.number().int().nonnegative().describe("Current group.revision from GET /state."),
    },
    writeAnnotations,
    async ({ roomId, mode, revision }) => storyToolResult(() => client.setGroupAccess(roomId, mode, revision)),
  );

  server.tool(
    "apollo_join_group_invite",
    "Join an Apollo group from an invitation link or code (POST /groups/join { code }).",
    { link: z.string().min(1).describe("Invitation link or UUID. Include the part after #.") },
    writeAnnotations,
    async ({ link }) => storyToolResult(() => client.joinGroupInvite(link)),
  );


  server.tool(
    "apollo_pin_chat",
    "Pin an Apollo chat to the top of your chat list (POST /rooms/{roomId}/pin { pinned: true }). Returns { pins: [{ room, priority }] }. The room then shows pinPriority in apollo_list_chats.",
    { roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats.") },
    writeAnnotations,
    async ({ roomId }) => storyToolResult(() => client.pinChat(roomId)),
  );

  server.tool(
    "apollo_unpin_chat",
    "Unpin an Apollo chat (POST /rooms/{roomId}/pin { pinned: false }). Returns the remaining { pins }.",
    { roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats.") },
    writeAnnotations,
    async ({ roomId }) => storyToolResult(() => client.unpinChat(roomId)),
  );

  server.tool(
    "apollo_mute_chat",
    "Mute notifications for an Apollo chat (POST /rooms/{roomId}/notifications { until }). Omit until to mute until you unmute. Pass until as Unix seconds for a timed mute. Returns { ok, mutedUntil } where -1 means muted until turned back on. The room shows mutedUntil while muted.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      until: z.number().int().positive().optional().describe("Optional Unix time in seconds when the mute ends. Omit to mute until unmuted."),
    },
    writeAnnotations,
    async ({ roomId, until }) => storyToolResult(() => client.muteChat(roomId, until ?? "forever")),
  );

  server.tool(
    "apollo_unmute_chat",
    "Unmute notifications for an Apollo chat (POST /rooms/{roomId}/notifications { until: 0 }). Returns { ok, mutedUntil: 0 }.",
    { roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats.") },
    writeAnnotations,
    async ({ roomId }) => storyToolResult(() => client.unmuteChat(roomId)),
  );

  server.tool(
    "apollo_mark_chat_unread",
    "Mark an Apollo chat unread (POST /rooms/{roomId}/unread { through, marker }). through must be the seq of a message still visible in the chat, usually the latest. The server stores the marker as rooms[].reminder. Returns { ok, marker }; keep marker if you want to pass it as reminder to apollo_mark_chat_read.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      through: z.number().int().nonnegative().describe("Seq of a visible message, usually the latest message in the chat."),
      marker: z.string().uuid().optional().describe("Optional UUID marker. Generated when omitted."),
    },
    writeAnnotations,
    async ({ roomId, through, marker }) => storyToolResult(() => client.markChatUnread(roomId, { through, marker })),
  );

  server.tool(
    "apollo_mark_chat_read",
    "Mark an Apollo chat read (POST /rooms/{roomId} { action: 'read', through, reminder? }). If the chat was marked unread manually, pass its rooms[].reminder, otherwise it stays unread. This does not send read receipts for individual messages.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      through: z.number().int().nonnegative().describe("Seq to mark read through, usually the latest message."),
      reminder: z.string().min(1).optional().describe("rooms[].reminder from apollo_list_chats, required to clear a manual unread mark."),
    },
    writeAnnotations,
    async ({ roomId, through, reminder }) => storyToolResult(() => client.markChatRead(roomId, { through, reminder })),
  );

  server.tool(
    "apollo_clear_chat",
    "Clear an Apollo chat's history for you only (POST /rooms/{roomId} { action: 'clear', through? }). Other members keep their copy. This cannot be undone. If through is omitted, every message currently visible to you is cleared. The room's history then reports clearedThrough.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      through: z.number().int().nonnegative().optional().describe("Clear messages up to this seq. Omit to clear all currently visible messages."),
    },
    destructiveAnnotations,
    async ({ roomId, through }) => storyToolResult(() => client.clearChat(roomId, through)),
  );

  server.tool(
    "apollo_block_user",
    "Block an Apollo Social user (POST /blocks { user, blocked: true }). The app says this removes the friendship and hides shared chats and stories. Unblock later with apollo_unblock_user. Provide userId or username.",
    {
      userId: z.string().min(1).optional().describe("User UUID."),
      username: z.string().min(1).optional().describe("Username, with or without @."),
    },
    destructiveAnnotations,
    async ({ userId, username }) => storyToolResult(async () => client.blockUser(await resolveUserId(client, { userId, username }))),
  );

  server.tool(
    "apollo_unblock_user",
    "Unblock an Apollo Social user (POST /blocks { user, blocked: false }). Provide userId or username. Success response shape is unverified.",
    {
      userId: z.string().min(1).optional().describe("User UUID."),
      username: z.string().min(1).optional().describe("Username, with or without @."),
    },
    writeAnnotations,
    async ({ userId, username }) => storyToolResult(async () => client.unblockUser(await resolveUserId(client, { userId, username }))),
  );

  server.tool(
    "apollo_reply_to_story",
    "Reply to an Apollo story (POST /rooms/{roomId}/story { text, clientID, storyReply, requestReceipts: true, autoRead: false }). The reply is delivered as a chat message in roomId whose storyCard is { kind: 'reply', id: storyId }. roomId must be the chat with the story's author. Returns { ok, seq }.",
    {
      roomId: z.string().min(1).describe("Chat room UUID with the story author, from apollo_list_chats."),
      storyId: z.string().min(1).describe("Story UUID being replied to."),
      text: z.string().min(1).describe("Reply text."),
      clientID: z.string().min(1).optional().describe("Optional client idempotency UUID."),
    },
    writeAnnotations,
    async ({ roomId, storyId, text, clientID }) =>
      storyToolResult(() => client.replyToStory(roomId, storyId, { text, ...(clientID ? { clientID } : {}) })),
  );

  server.tool(
    "apollo_reply_to_note",
    "Reply to an Apollo note (POST /rooms/{roomId} { text, clientID, noteReply, requestReceipts: true, autoRead: false }). The delivered chat message has noteReply { id: noteId }. roomId must be the chat with the note's owner. Returns { ok, seq }.",
    {
      roomId: z.string().min(1).describe("Chat room UUID with the note owner, from apollo_list_chats."),
      noteId: z.string().min(1).describe("Note UUID being replied to, from apollo_list_notes."),
      text: z.string().min(1).describe("Reply text."),
      clientID: z.string().min(1).optional().describe("Optional client idempotency UUID."),
    },
    writeAnnotations,
    async ({ roomId, noteId, text, clientID }) =>
      storyToolResult(() => client.replyToNote(roomId, noteId, { text, ...(clientID ? { clientID } : {}) })),
  );

  server.tool(
    "apollo_edit_message",
    "Edit the text of a message you sent (POST /messages/{seq}/edit { clientID, revision, text }). If revision is omitted, it is read from the message's editCount in /state or room history, or defaults to 0. Returns { ok, seq, revision, replayed }.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).describe("Seq of your message to edit."),
      text: z.string().min(1).describe("New message text."),
      revision: z.number().int().nonnegative().optional().describe("Current edit revision of the message: 0 if unedited, otherwise the message's editCount or the revision returned by the previous edit. Not the room revision. Looked up automatically when omitted."),
      clientID: z.string().uuid().optional().describe("Optional idempotency UUID. A fresh UUID is generated for each edit. To retry an edit, reuse the same clientID and revision."),
      roomId: z.string().min(1).optional().describe("Optional room UUID containing the message. Narrows the revision lookup."),
    },
    writeAnnotations,
    async ({ messageSeq, text, revision, clientID, roomId }) =>
      storyToolResult(async () => ({
        messageSeq,
        ...(await client.editMessage(messageSeq, text, {
          ...(revision !== undefined ? { revision } : {}),
          ...(clientID !== undefined ? { clientID } : {}),
          ...(roomId !== undefined ? { roomId } : {}),
        })),
      })),
  );

  server.tool(
    "apollo_set_typing",
    "Show or hide your typing indicator in an Apollo chat (POST /rooms/{roomId}/typing { active, nonce, after? }). Returns { ok, nonce }; pass the same nonce when stopping.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      active: z.boolean().describe("true while typing, false when typing stops."),
      nonce: z.string().min(1).optional().describe("Optional nonce. Generated when omitted."),
      after: z.number().int().nonnegative().optional().describe("Optional latest seq seen in the chat. The iOS app sends it when starting to type."),
    },
    writeAnnotations,
    async ({ roomId, active, nonce, after }) =>
      storyToolResult(() =>
        client.setTyping(roomId, {
          active,
          ...(nonce ? { nonce } : {}),
          ...(after !== undefined ? { after } : {}),
        }),
      ),
  );

  server.tool(
    "apollo_mark_story_viewed",
    "Mark an Apollo story as viewed (POST /stories/{storyId}/view {}). Returns { ok, viewCount }.",
    { storyId: z.string().min(1).describe("Story UUID.") },
    writeAnnotations,
    async ({ storyId }) => storyToolResult(() => client.markStoryViewed(storyId)),
  );

  server.tool(
    "apollo_send_voice_message",
    "Send a voice message to an Apollo chat (POST /rooms/{roomId} { voice, text: '', clientID, autoRead: false, requestReceipts: true }). Provide audioBase64 or filePath. Maximum 60 seconds and 2 MiB after conversion. With ffmpeg installed, other audio formats are converted to AAC-LC mono 24 kHz M4A. Returns { ok, seq }.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      audioBase64: z.string().min(1).optional().describe("Base64-encoded M4A audio, or another audio format if ffmpeg is available."),
      filePath: z.string().min(1).optional().describe("Path to an audio file on the MCP server machine, as an alternative to audioBase64."),
      clientID: z.string().min(1).optional().describe("Optional idempotency UUID. Auto-generated if omitted."),
    },
    writeAnnotations,
    async ({ roomId, audioBase64, filePath, clientID }) =>
      storyToolResult(async () => {
        const input = await readVoiceInput({
          ...(audioBase64 !== undefined ? { audioBase64 } : {}),
          ...(filePath !== undefined ? { filePath } : {}),
        });
        const { audio, converted } = await prepareVoiceAudio(input);
        const result = await client.sendVoiceMessage(roomId, audio, clientID !== undefined ? { clientID } : {});
        return { roomId: roomId.toLowerCase(), converted, ...result };
      }),
  );

  server.tool(
    "apollo_send_video_message",
    "Send a chat video (POST /rooms/{roomId}/video with base64 finalized H.264 MP4 in video and a base64 JPEG preview in photo). Provide videoBase64 or filePath. Chat videos are limited to 60 seconds and 8,000,000 bytes. With ffmpeg, other formats are converted to H.264/AAC MP4 and a JPEG preview is generated when none is supplied. View-once is not supported. Returns { ok, seq }.",
    {
      roomId: z.string().min(1).describe("Chat room UUID from apollo_list_chats."),
      videoBase64: z.string().min(1).optional().describe("Base64-encoded video, or another video format if ffmpeg is available."),
      filePath: z.string().min(1).optional().describe("Path to a video file on the MCP server machine, as an alternative to videoBase64."),
      previewBase64: z.string().min(1).optional().describe("Optional base64 JPEG preview. Generated from the first frame with ffmpeg when omitted."),
      previewPath: z.string().min(1).optional().describe("Optional path to a preview image on the MCP server machine."),
      text: z.string().optional().describe("Optional caption."),
      clientID: z.string().min(1).optional().describe("Optional idempotency UUID. Auto-generated if omitted."),
      viewOnce: z.boolean().optional().describe("Not supported for chat video. Passing true is rejected."),
    },
    writeAnnotations,
    async ({ roomId, videoBase64, filePath, previewBase64, previewPath, text, clientID, viewOnce }) =>
      storyToolResult(async () => {
        if (viewOnce) throw new Error("View-once is not supported for chat videos.");
        const input = await readVideoInput({
          ...(videoBase64 !== undefined ? { videoBase64 } : {}),
          ...(filePath !== undefined ? { filePath } : {}),
        });
        const previewInput = await readPreviewInput({
          ...(previewBase64 !== undefined ? { previewBase64 } : {}),
          ...(previewPath !== undefined ? { previewPath } : {}),
        });
        const prepared = await prepareVideo(input, "chat", previewInput);
        const result = await client.sendVideoMessage(roomId, prepared.video, {
          preview: prepared.preview,
          ...(text !== undefined ? { text } : {}),
          ...(clientID !== undefined ? { clientID } : {}),
        });
        return { roomId: roomId.toLowerCase(), converted: prepared.converted, duration: prepared.duration ?? null, ...result };
      }),
  );

  registerApolloExtraMutatingTools(server, client);

  server.tool(
    "apollo_create_event",
    "Create an Apollo Social event/meetup via POST /events. Defaults to 'friends' visibility. Returns { ok: true, id }.",
    {
      title: z.string().min(1).describe("Event title."),
      location: z.string().min(1).describe("Event location / venue name or address."),
      date: z
        .union([z.number(), z.string().min(1)])
        .describe("Event start time as Unix epoch seconds (e.g. 1798600679) or ISO-8601 string (e.g. '2026-12-30T19:00:00Z')."),
      visibility: z
        .enum(["public", "friends", "private"])
        .optional()
        .describe("Who can see the event: 'friends' (default), 'private' (invite-only), or 'public'."),
      latitude: z.number().optional().describe("Optional venue latitude."),
      longitude: z.number().optional().describe("Optional venue longitude."),
      photoPath: z.string().min(1).optional().describe("Optional local path to a JPEG cover photo (base64-encoded into 'photo')."),
      invitees: z.array(z.string().min(1)).optional().describe("Optional list of friend user UUIDs to invite."),
      clientID: z.string().min(1).optional().describe("Optional client-generated idempotency ID."),
    },
    writeAnnotations,
    async ({ title, location, date, visibility, latitude, longitude, photoPath, invitees, clientID }) => {
      const photo = photoPath ? await readFileAsBase64(photoPath) : undefined;
      const result = await client.createEvent({
        title,
        location,
        date,
        visibility,
        latitude,
        longitude,
        photo,
        invitees,
        clientID,
      });
      return jsonResult(result);
    },
  );

  server.tool(
    "apollo_rsvp_event",
    "Set your RSVP status (going: true or false) for an Apollo Social event via POST /events.",
    {
      eventId: z.string().min(1).describe("Event UUID (from apollo_list_events)."),
      going: z.boolean().describe("true to mark yourself as going; false to un-RSVP / mark not going."),
      revision: z.number().int().optional().describe("Optional event revision number from apollo_list_events."),
      invitees: z.array(z.string().min(1)).optional().describe("Optional additional friend user UUIDs to invite."),
    },
    writeAnnotations,
    async ({ eventId, going, revision, invitees }) => {
      const result = await client.rsvpEvent({ eventId, going, revision, invitees });
      return jsonResult({ eventId, going, ...result });
    },
  );

  server.tool(
    "apollo_cancel_event",
    "Cancel an Apollo Social event you host via POST /events { event, action: 'cancel' }.",
    {
      eventId: z.string().min(1).describe("Event UUID to cancel."),
      revision: z.number().int().optional().describe("Optional event revision number."),
    },
    destructiveAnnotations,
    async ({ eventId, revision }) => {
      const result = await client.cancelEvent({ eventId, revision });
      return jsonResult({ eventId, action: "cancel", ...result });
    },
  );

  // ---- Event editing ----

  server.tool(
    "apollo_edit_event",
    "Edit an upcoming Apollo Social event you host via POST /events { action: 'edit', event, revision, ... }.",
    {
      eventId: z.string().min(1).describe("Event UUID to edit."),
      revision: z.number().int().nonnegative().describe("Current event revision from apollo_list_events (required by server)."),
      title: z.string().min(1).describe("Updated event title."),
      location: z.string().min(1).describe("Updated event location."),
      date: z.union([z.number(), z.string()]).describe("Updated event date (Unix epoch seconds or ISO-8601 string)."),
      visibility: z.enum(["public", "private"]).describe("Event visibility: 'public' or 'private' (server rejects 'friends' on edit)."),
      latitude: z.number().optional().describe("Optional latitude."),
      longitude: z.number().optional().describe("Optional longitude."),
      photoPath: z.string().min(1).optional().describe("Optional local path to a replacement JPEG cover photo."),
      photoBase64: z.string().min(1).optional().describe("Optional base64-encoded replacement JPEG cover photo."),
      removePhoto: z.boolean().optional().describe("Set true to remove the existing cover photo."),
      invitees: z.array(z.string().min(1)).optional().describe("Optional list of friend user UUIDs to invite."),
      clientID: z.string().min(1).optional().describe("Optional client idempotency UUID."),
    },
    writeAnnotations,
    async ({ eventId, revision, title, location, date, visibility, latitude, longitude, photoPath, photoBase64, removePhoto, invitees, clientID }) => {
      const photo = photoBase64 ?? (photoPath ? (await fs.readFile(photoPath)).toString("base64") : undefined);
      const result = await client.editEvent({
        eventId,
        revision,
        title,
        location,
        date,
        visibility,
        latitude,
        longitude,
        photo,
        removePhoto,
        invitees,
        clientID,
      });
      return jsonResult({ eventId, action: "edit", revision, ...result });
    },
  );


}

/**
 * Registers all Apollo Social MCP tools (Phase 1 read-only + Phase 2/3 mutating).
 */
export function registerApolloTools(server: McpServer, client: ApolloClient, limiter?: WriteRateLimiter): void {
  registerApolloReadTools(server, client);
  registerApolloMutatingTools(server, client, limiter);
}
