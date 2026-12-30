import fs from "node:fs/promises";
import {
  REPORT_REASONS,
  searchGifs,
  type ApolloClient,
  type ReportReason,
} from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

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

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

const destructiveAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

const reportReasonSchema = z.enum(REPORT_REASONS as unknown as [ReportReason, ...ReportReason[]]);

export function registerApolloExtraReadTools(server: McpServer, client: ApolloClient): void {
  server.tool(
    "apollo_get_message_photo",
    "Download a chat photo attachment via GET /messages/{seq}/photo. Optionally saves to outputPath or returns base64.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().min(1)]).describe("Message sequence number (seq)."),
      outputPath: z.string().min(1).optional().describe("Optional local file path to write the downloaded image bytes."),
      includeBase64: z.boolean().optional().describe("Include base64-encoded image bytes in the response (default false)."),
    },
    readOnlyAnnotations,
    async ({ messageSeq, outputPath, includeBase64 }) => {
      const photo = await client.getMessagePhoto(messageSeq);
      if (outputPath) {
        await fs.writeFile(outputPath, photo.data);
      }
      return jsonResult({
        messageSeq,
        contentType: photo.contentType,
        bytes: photo.data.byteLength,
        ...(outputPath ? { savedTo: outputPath } : {}),
        ...(includeBase64 ? { base64: Buffer.from(photo.data).toString("base64") } : {}),
      });
    },
  );

  server.tool(
    "apollo_search_gifs",
    "Search GIFs for Apollo chat messages (built-in Noto animated emoji GIFs 'noto:*', plus Giphy when GIPHY_API_KEY is configured).",
    {
      query: z.string().optional().describe("Search query (omit for trending/default GIFs)."),
      limit: z.number().int().positive().max(50).optional().describe("Maximum results to return (default 20, max 50)."),
      source: z.enum(["auto", "giphy", "noto"]).optional().describe("Source filter: 'auto' (default), 'giphy', or 'noto'."),
    },
    readOnlyAnnotations,
    async ({ query, limit, source }) => {
      const gifs = await searchGifs(query ?? "", { limit, source });
      return jsonResult({ count: gifs.length, gifs });
    },
  );

  server.tool(
    "apollo_browse_music",
    "Browse or preview Apollo story music clips via POST /music (returns 503 when server musicEnabled is false).",
    {
      action: z.enum(["browse", "play", "fetch"]).optional().describe("Music action: 'browse' (default), 'play', or 'fetch'."),
      clipId: z.string().min(1).optional().describe("Clip ID (required for 'play' and 'fetch')."),
    },
    readOnlyAnnotations,
    async ({ action = "browse", clipId }) => {
      let result: Record<string, unknown>;
      if (action === "play") {
        if (!clipId) throw new Error("clipId is required when action is 'play'.");
        result = await client.getMusicPreview(clipId);
      } else if (action === "fetch") {
        if (!clipId) throw new Error("clipId is required when action is 'fetch'.");
        result = await client.fetchMusicClip(clipId);
      } else {
        result = await client.browseMusic();
      }
      return jsonResult({ action, ...result });
    },
  );

  server.tool(
    "apollo_get_phone_status",
    "Check phone verification availability and status for the authenticated Apollo account (GET /phone).",
    {},
    readOnlyAnnotations,
    async () => {
      const status = await client.getPhoneStatus();
      return jsonResult(status);
    },
  );
}

export function registerApolloExtraMutatingTools(server: McpServer, client: ApolloClient): void {
  // ---- Notifications ----

  server.tool(
    "apollo_set_notification_read",
    "Mark an Apollo notification read or unread via POST /notifications/status.",
    {
      id: z.number().int().positive().describe("Notification id from apollo_list_notifications."),
      read: z.boolean().describe("true to mark read, false to mark unread."),
    },
    writeAnnotations,
    async ({ id, read }) => {
      const result = await client.setNotificationRead(id, read);
      return jsonResult({ id, read, ...result });
    },
  );

  server.tool(
    "apollo_mark_notification_opened",
    "Record that an Apollo notification was opened via POST /notifications/opened.",
    {
      id: z.number().int().positive().describe("Notification id from apollo_list_notifications."),
    },
    writeAnnotations,
    async ({ id }) => {
      const result = await client.markNotificationOpened(id);
      return jsonResult({ id, ...result });
    },
  );

  server.tool(
    "apollo_clear_notifications",
    "Clear Apollo notifications through the given notification id via POST /notifications/clear.",
    {
      through: z.number().int().positive().describe("Highest notification id to clear through."),
    },
    destructiveAnnotations,
    async ({ through }) => {
      const result = await client.clearNotifications(through);
      return jsonResult({ through, ...result });
    },
  );

  // ---- Story pin / audience / vote ----

  server.tool(
    "apollo_pin_story",
    "Pin or unpin one of your own Apollo stories on your profile via POST /stories/{storyId} (max 12 pinned).",
    {
      storyId: z.string().min(1).describe("Story UUID."),
      pinned: z.boolean().describe("true to pin, false to unpin."),
    },
    writeAnnotations,
    async ({ storyId, pinned }) => {
      const result = await client.pinStory(storyId, pinned);
      return jsonResult({ storyId, pinned, ...result });
    },
  );

  server.tool(
    "apollo_set_story_audience",
    "Switch one of your own Apollo stories between public and friends-only via POST /stories/{storyId}.",
    {
      storyId: z.string().min(1).describe("Story UUID."),
      isPublic: z.boolean().describe("true for public, false for friends-only."),
    },
    writeAnnotations,
    async ({ storyId, isPublic }) => {
      const result = await client.setStoryAudience(storyId, isPublic);
      return jsonResult({ storyId, public: isPublic, ...result });
    },
  );

  server.tool(
    "apollo_vote_story",
    "Upvote (1), downvote (-1), or clear (0) your vote on an Apollo story via POST /stories/{storyId}.",
    {
      storyId: z.string().min(1).describe("Story UUID."),
      vote: z.union([z.literal(1), z.literal(0), z.literal(-1)]).describe("1 = upvote, 0 = clear vote, -1 = downvote."),
    },
    writeAnnotations,
    async ({ storyId, vote }) => {
      const result = await client.voteStory(storyId, vote);
      return jsonResult({ storyId, vote, ...result });
    },
  );

  // ---- Reports ----

  server.tool(
    "apollo_report_message",
    "Report an Apollo chat message via POST /messages/{seq}/report.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().min(1)]).describe("Message sequence number (seq)."),
      reason: reportReasonSchema.describe("Report reason: 'Spam', 'Inappropriate content', 'Harassment', or 'Other'."),
    },
    destructiveAnnotations,
    async ({ messageSeq, reason }) => {
      const result = await client.reportMessage(messageSeq, reason);
      return jsonResult({ messageSeq, reason, ...result });
    },
  );

  server.tool(
    "apollo_report_story",
    "Report an Apollo story via POST /stories/{storyId} { reason }.",
    {
      storyId: z.string().min(1).describe("Story UUID to report."),
      reason: reportReasonSchema.describe("Report reason: 'Spam', 'Inappropriate content', 'Harassment', or 'Other'."),
    },
    destructiveAnnotations,
    async ({ storyId, reason }) => {
      const result = await client.reportStory(storyId, reason);
      return jsonResult({ storyId, reason, ...result });
    },
  );

  server.tool(
    "apollo_report_profile",
    "Report an Apollo user profile via POST /profiles/{userId}/report.",
    {
      userId: z.string().min(1).describe("User UUID to report."),
      reason: reportReasonSchema.describe("Report reason: 'Spam', 'Inappropriate content', 'Harassment', or 'Other'."),
    },
    destructiveAnnotations,
    async ({ userId, reason }) => {
      const result = await client.reportProfile(userId, reason);
      return jsonResult({ userId, reason, ...result });
    },
  );

  server.tool(
    "apollo_report_event",
    "Report an Apollo event via POST /events/{eventId}/report.",
    {
      eventId: z.string().min(1).describe("Event UUID to report."),
      reason: reportReasonSchema.describe("Report reason: 'Spam', 'Inappropriate content', 'Harassment', or 'Other'."),
    },
    destructiveAnnotations,
    async ({ eventId, reason }) => {
      const result = await client.reportEvent(eventId, reason);
      return jsonResult({ eventId, reason, ...result });
    },
  );

  // ---- View-once photo & receipts ----

  server.tool(
    "apollo_open_view_once_photo",
    "Open a view-once photo message via POST /messages/{seq}/open. Consumes the one-time view on the server.",
    {
      messageSeq: z.union([z.number().int().positive(), z.string().min(1)]).describe("Message sequence number (seq)."),
      outputPath: z.string().min(1).optional().describe("Optional local file path to save the JPEG bytes."),
      includeBase64: z.boolean().optional().describe("Include base64-encoded image bytes in the response (default false)."),
    },
    destructiveAnnotations,
    async ({ messageSeq, outputPath, includeBase64 }) => {
      const photo = await client.openViewOncePhoto(messageSeq);
      if (outputPath) {
        await fs.writeFile(outputPath, photo.data);
      }
      return jsonResult({
        messageSeq,
        contentType: photo.contentType,
        bytes: photo.data.byteLength,
        ...(outputPath ? { savedTo: outputPath } : {}),
        ...(includeBase64 ? { base64: Buffer.from(photo.data).toString("base64") } : {}),
      });
    },
  );

  server.tool(
    "apollo_send_delivery_receipts",
    "Send delivery receipts for one or more Apollo message seqs via POST /chat/delivery.",
    {
      messageSeqs: z.array(z.number().int().positive()).min(1).describe("Non-empty list of positive message seq numbers."),
    },
    writeAnnotations,
    async ({ messageSeqs }) => {
      const result = await client.sendDeliveryReceipts(messageSeqs);
      return jsonResult({ messageSeqs, ...result });
    },
  );

  server.tool(
    "apollo_send_read_receipts",
    "Send per-message read receipts in a chat room via POST /rooms/{roomId}/viewed.",
    {
      roomId: z.string().min(1).describe("Chat room UUID."),
      messageSeqs: z.array(z.number().int().positive()).min(1).describe("Non-empty list of positive message seq numbers."),
    },
    writeAnnotations,
    async ({ roomId, messageSeqs }) => {
      const result = await client.sendReadReceipts(roomId, messageSeqs);
      return jsonResult({ roomId: roomId.toLowerCase(), messageSeqs, ...result });
    },
  );

  // ---- Friends & Blasts ----

  server.tool(
    "apollo_remove_friend",
    "Remove an existing Apollo friend via POST /links { user, action: 'remove' }.",
    {
      userId: z.string().min(1).describe("Friend's user UUID to remove."),
    },
    destructiveAnnotations,
    async ({ userId }) => {
      const result = await client.removeFriend(userId);
      return jsonResult({ userId: userId.toLowerCase(), action: "remove", ...result });
    },
  );

  server.tool(
    "apollo_send_blast",
    "Send a weekly Apollo Blast message to selected mutual friends via POST /blasts.",
    {
      text: z.string().min(1).describe("Blast message text."),
      recipientIDs: z.array(z.string().min(1)).min(1).describe("Friend user UUIDs to receive the blast."),
      id: z.string().min(1).optional().describe("Optional client UUID idempotency key."),
    },
    writeAnnotations,
    async ({ text, recipientIDs, id }) => {
      const result = await client.sendBlast({ text, recipientIDs, id });
      return jsonResult({ recipientCount: recipientIDs.length, ...result });
    },
  );

}
