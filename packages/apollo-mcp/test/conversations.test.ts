import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ALL_TOOL_NAMES, registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Tool = {
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
};

describe("apollo-mcp conversation controls (offline mocked fetch)", () => {
  it("registers the new tools and maps them to the API", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
        calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
        if (path.endsWith("/pin")) return new Response(JSON.stringify({ pins: [] }));
        if (path.endsWith("/notifications")) return new Response(JSON.stringify({ ok: true, mutedUntil: (body as { until: number }).until }));
        if (path === "/state") return new Response(JSON.stringify({ blocked: [], rooms: [] }));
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
    assert.equal(ALL_TOOL_NAMES.length, 65);
    assert.equal(all.size, 65);
    assert.ok(ro.has("apollo_list_blocked_users"));
    for (const name of [
      "apollo_pin_chat",
      "apollo_unpin_chat",
      "apollo_mute_chat",
      "apollo_unmute_chat",
      "apollo_mark_chat_unread",
      "apollo_mark_chat_read",
      "apollo_clear_chat",
      "apollo_block_user",
      "apollo_unblock_user",
    ]) {
      assert.ok(all.has(name), name);
      assert.equal(ro.has(name), false, name);
    }
    assert.equal(all.get("apollo_clear_chat")?.annotations.destructiveHint, true);
    assert.equal(all.get("apollo_block_user")?.annotations.destructiveHint, true);

    const roomId = "room-1";
    await all.get("apollo_pin_chat")!.cb({ roomId });
    await all.get("apollo_unpin_chat")!.cb({ roomId });
    await all.get("apollo_mute_chat")!.cb({ roomId });
    await all.get("apollo_mute_chat")!.cb({ roomId, until: 1798603633 });
    await all.get("apollo_unmute_chat")!.cb({ roomId });
    const unread = await all.get("apollo_mark_chat_unread")!.cb({ roomId, through: 5 });
    assert.match(unread.content[0]!.text, /"marker"/);
    await all.get("apollo_mark_chat_read")!.cb({ roomId, through: 5, reminder: "abc" });
    await all.get("apollo_clear_chat")!.cb({ roomId });
    await all.get("apollo_block_user")!.cb({ userId: "User-2" });
    await all.get("apollo_unblock_user")!.cb({ userId: "user-2" });
    await ro.get("apollo_list_blocked_users")!.cb({});

    assert.deepEqual(calls[0], { method: "POST", path: "/rooms/room-1/pin", body: { pinned: true } });
    assert.deepEqual(calls[1], { method: "POST", path: "/rooms/room-1/pin", body: { pinned: false } });
    assert.deepEqual(calls[2], { method: "POST", path: "/rooms/room-1/notifications", body: { until: -1 } });
    assert.deepEqual(calls[3], { method: "POST", path: "/rooms/room-1/notifications", body: { until: 1798603633 } });
    assert.deepEqual(calls[4], { method: "POST", path: "/rooms/room-1/notifications", body: { until: 0 } });
    assert.equal(calls[5]?.path, "/rooms/room-1/unread");
    assert.deepEqual(calls[6], { method: "POST", path: "/rooms/room-1", body: { action: "read", through: 5, reminder: "abc" } });
    assert.deepEqual(calls[7], { method: "POST", path: "/rooms/room-1", body: { action: "clear" } });
    assert.deepEqual(calls[8], { method: "POST", path: "/blocks", body: { user: "user-2", blocked: true } });
    assert.deepEqual(calls[9], { method: "POST", path: "/blocks", body: { user: "user-2", blocked: false } });
  });
});
