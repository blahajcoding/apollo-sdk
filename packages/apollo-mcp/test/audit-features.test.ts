import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ALL_TOOL_NAMES, registerApolloTools } from "../src/tools.js";

const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const TINY_JPEG_B64 = TINY_JPEG.toString("base64");

describe("apollo-mcp audit-ported tools", () => {
  it("registers all 20 new tools and excludes sensitive account/phone writes from MCP", () => {
    const names = new Set<string>(ALL_TOOL_NAMES);
    for (const expected of [
      "apollo_get_message_photo",
      "apollo_search_gifs",
      "apollo_browse_music",
      "apollo_get_phone_status",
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
      "apollo_edit_event",
    ]) {
      assert.ok(names.has(expected), `Missing tool: ${expected}`);
    }
    for (const excluded of ["apollo_logout", "apollo_delete_account", "apollo_start_phone_verification"]) {
      assert.ok(!names.has(excluded), `Should not expose sensitive tool: ${excluded}`);
    }
  });

  it("executes all new MCP tool handlers cleanly against mocked fetch", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const client = new ApolloClient({
      token: "test-token",
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : null;
        calls.push({ url, method, body });
        if (url.endsWith("/photo") || url.endsWith("/open")) {
          return new Response(TINY_JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });
        }
        if (url.endsWith("/phone")) {
          return new Response(JSON.stringify({ available: false, verified: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });

    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>>();
    const fakeServer = {
      tool(
        name: string,
        _desc: string,
        _schema: unknown,
        _ann: unknown,
        cb: (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>,
      ) {
        handlers.set(name, cb);
      },
    } as unknown as McpServer;

    registerApolloTools(fakeServer, client);

    const run = async (name: string, args: Record<string, unknown>) => {
      const h = handlers.get(name);
      assert.ok(h, `Handler missing: ${name}`);
      const out = await h(args);
      return JSON.parse(out.content[0]!.text);
    };

    const editRes = await run("apollo_edit_event", {
      eventId: "11111111-1111-4111-8111-111111111111",
      revision: 2,
      title: "Edited Party",
      location: "Soho",
      date: 1800000000,
      visibility: "private",
    });
    assert.equal(editRes.ok, true);

    const photoRes = await run("apollo_get_message_photo", { messageSeq: 10, includeBase64: true });
    assert.equal(photoRes.base64, TINY_JPEG_B64);

    const openRes = await run("apollo_open_view_once_photo", { messageSeq: 11, includeBase64: true });
    assert.equal(openRes.base64, TINY_JPEG_B64);

    const gifRes = await run("apollo_search_gifs", { query: "fire", source: "noto" });
    assert.ok(gifRes.count >= 1);

    const phoneRes = await run("apollo_get_phone_status", {});
    assert.equal(phoneRes.available, false);

    await run("apollo_browse_music", {});
    await run("apollo_set_notification_read", { id: 5, read: true });
    await run("apollo_mark_notification_opened", { id: 5 });
    await run("apollo_clear_notifications", { through: 5 });
    await run("apollo_pin_story", { storyId: "11111111-1111-4111-8111-111111111111", pinned: true });
    await run("apollo_set_story_audience", { storyId: "11111111-1111-4111-8111-111111111111", isPublic: false });
    await run("apollo_vote_story", { storyId: "11111111-1111-4111-8111-111111111111", vote: 1 });
    await run("apollo_report_message", { messageSeq: 10, reason: "Spam" });
    await run("apollo_report_story", { storyId: "11111111-1111-4111-8111-111111111111", reason: "Other" });
    await run("apollo_report_profile", { userId: "11111111-1111-4111-8111-111111111111", reason: "Harassment" });
    await run("apollo_report_event", { eventId: "11111111-1111-4111-8111-111111111111", reason: "Inappropriate content" });
    await run("apollo_send_delivery_receipts", { messageSeqs: [10, 11] });
    await run("apollo_send_read_receipts", { roomId: "8f292cf6-05da-4d13-9ec4-931b2472253d", messageSeqs: [11] });
    await run("apollo_remove_friend", { userId: "10a2d62d-2210-45a1-a5ac-4314804b2428" });
    await run("apollo_send_blast", { text: "Hey", recipientIDs: ["10a2d62d-2210-45a1-a5ac-4314804b2428"] });
    await run("apollo_send_message", {
      roomId: "8f292cf6-05da-4d13-9ec4-931b2472253d",
      photoBase64: TINY_JPEG_B64,
      snap: true,
      replyTo: 10,
    });

    const lastSend = calls.at(-1)!;
    assert.equal((lastSend.body as Record<string, unknown>).snap, TINY_JPEG_B64);
    assert.equal((lastSend.body as Record<string, unknown>).photo, undefined);
    assert.equal((lastSend.body as Record<string, unknown>).replyTo, 10);
  });
});
