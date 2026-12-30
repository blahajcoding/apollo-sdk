import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ALL_TOOL_NAMES, registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Tool = {
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
};

describe("apollo-mcp story replies, edits, typing, activity (offline mocked fetch)", () => {
  it("registers the new tools and maps them to the API", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
        calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
        if (path.endsWith("/detail")) return new Response(JSON.stringify({ story: { id: "s" } }));
        if (path.endsWith("/story")) return new Response(JSON.stringify({ ok: true, seq: 9 }));
        return new Response(JSON.stringify({ ok: true }));
      },
    });
    const collect = (readOnly: boolean) => {
      const tools = new Map<string, Tool>();
      const server = {
        tool(name: string, _d: string, _s: unknown, annotations: Tool["annotations"], cb: Tool["cb"]) {
          tools.set(name, { annotations, cb });
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(server, client);
      else registerApolloTools(server, client);
      return tools;
    };
    const ro = collect(true);
    const all = collect(false);
    assert.equal(ALL_TOOL_NAMES.length, 67);
    assert.equal(all.size, 67);
    assert.ok(ro.has("apollo_get_chat_activity"));
    assert.ok(ro.has("apollo_get_story_detail"));
    for (const name of ["apollo_reply_to_story", "apollo_edit_message", "apollo_set_typing", "apollo_mark_story_viewed"]) {
      assert.ok(all.has(name), name);
      assert.equal(ro.has(name), false, name);
    }
    const reply = await all.get("apollo_reply_to_story")!.cb({ roomId: "ROOM", storyId: "STORY", text: "hi", clientID: "c" });
    assert.match(reply.content[0]!.text, /"seq": 9/);
    await all.get("apollo_edit_message")!.cb({ messageSeq: 9, text: "[test] edited", revision: 0, clientID: "11111111-1111-4111-8111-111111111111" });
    await all.get("apollo_set_typing")!.cb({ roomId: "room", active: true, nonce: "n", after: 9 });
    await all.get("apollo_mark_story_viewed")!.cb({ storyId: "story" });
    await ro.get("apollo_get_chat_activity")!.cb({ roomId: "room" });
    await ro.get("apollo_get_story_detail")!.cb({ storyId: "story", message: 9 });
    assert.deepEqual(calls[0], {
      method: "POST",
      path: "/rooms/room/story",
      body: { text: "hi", clientID: "c", storyReply: "story", requestReceipts: true, autoRead: false },
    });
    assert.deepEqual(calls[1], { method: "POST", path: "/messages/9/edit", body: { clientID: "11111111-1111-4111-8111-111111111111", revision: 0, text: "[test] edited" } });
    assert.deepEqual(calls[2], { method: "POST", path: "/rooms/room/typing", body: { active: true, nonce: "n", after: 9 } });
    assert.deepEqual(calls[3], { method: "POST", path: "/stories/story/view", body: {} });
    assert.deepEqual(calls[4], { method: "GET", path: "/rooms/room/activity" });
    assert.deepEqual(calls[5], { method: "POST", path: "/stories/story/detail", body: { message: 9 } });
  });

  it("lets the edit tool look up the current revision automatically", async () => {
    const edits: unknown[] = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === "/state") {
          return new Response(JSON.stringify({ rooms: [{ id: "room", revision: 12, messages: [{ seq: 9, editCount: 1 }] }] }));
        }
        edits.push({ path, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ ok: true, seq: 9, revision: 2, replayed: false }));
      },
    });
    const tools = new Map<string, Tool>();
    const server = {
      tool(name: string, _d: string, _s: unknown, annotations: Tool["annotations"], cb: Tool["cb"]) {
        tools.set(name, { annotations, cb });
      },
    } as unknown as McpServer;
    registerApolloTools(server, client);
    const result = await tools.get("apollo_edit_message")!.cb({ messageSeq: 9, text: "[test] again", roomId: "room" });
    assert.equal(result.isError, undefined);
    assert.deepEqual(JSON.parse(result.content[0]!.text), { messageSeq: 9, ok: true, seq: 9, revision: 2, replayed: false });
    const sent = edits[0] as { path: string; body: { clientID: string; revision: number; text: string } };
    assert.equal(sent.path, "/messages/9/edit");
    assert.equal(sent.body.revision, 1);
    assert.equal(sent.body.text, "[test] again");
    assert.match(sent.body.clientID, /^[0-9a-f-]{36}$/);
  });
});
