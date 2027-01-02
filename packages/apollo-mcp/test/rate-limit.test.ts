import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApolloClient } from "@blahajcoding/apollo-client";
import { WriteRateLimiter, loadRateLimitConfig, sharedWriteRateLimiter } from "../src/rate-limit.js";
import { PHASE1_READ_ONLY_TOOL_NAMES, registerApolloTools } from "../src/tools.js";
import { createApolloHttpServer } from "../src/http-server.js";

type Result = { isError?: boolean; content: Array<{ type: string; text: string }> };
type Handler = (args: Record<string, unknown>) => Promise<Result>;

function setup(env: Record<string, string> = {}, state: unknown = null) {
  let now = 1_000_000;
  const limiter = new WriteRateLimiter({ config: loadRateLimitConfig(env), now: () => now });
  const calls: string[] = [];
  const client = new Proxy({} as Record<string, unknown>, {
    get(_target, prop) {
      if (prop === "getCachedState") return () => state;
      if (prop === "then") return undefined;
      return async (...args: unknown[]) => {
        calls.push(String(prop));
        if (prop === "createRoom") return { id: "room-from-" + String((args[0] as string[])[0]) };
        if (prop === "findUser") return { id: "id-" + String(args[0]), username: args[0] };
        return { ok: true, seq: calls.length };
      };
    },
  }) as unknown as ApolloClient;
  const session = (custom: WriteRateLimiter | null = limiter) => {
    const tools = new Map<string, Handler>();
    const server = {
      tool(...args: unknown[]) {
        tools.set(String(args[0]), args[args.length - 1] as Handler);
      },
    } as unknown as McpServer;
    registerApolloTools(server, client, custom ?? undefined);
    return tools;
  };
  const tools = session();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const tool = tools.get(name);
    assert.ok(tool, name);
    try {
      return await tool(args);
    } catch (err) {
      // Some handlers rethrow errors from the fake client; that still means the call passed the limiter.
      return { isError: true, content: [{ type: "text", text: String(err) }] };
    }
  };
  return { limiter, calls, call, session, client, advance: (ms: number) => { now += ms; } };
}

function limited(r: Result): boolean {
  return r.isError === true && r.content[0]?.text.startsWith("Rate limited:") === true;
}

let counter = 0;
function text(): string {
  counter += 1;
  return "message " + counter;
}

describe("MCP write rate limits", () => {
  it("limits each room across message tools while allowing other rooms", async () => {
    const s = setup();
    const tools = ["apollo_send_message", "apollo_reply_to_story", "apollo_reply_to_note", "apollo_edit_message"];
    for (let i = 0; i < 6; i++) {
      const name = tools[i % tools.length]!;
      const r = await s.call(name, { roomId: i % 2 ? "ROOM-A" : "room-a", messageSeq: i + 1, storyId: "s", noteId: "n", text: text() });
      assert.equal(limited(r), false);
    }
    const before = s.calls.length;
    const blocked = await s.call("apollo_send_message", { roomId: "room-a", gifID: "gif" });
    assert.equal(blocked.isError, true);
    assert.equal(blocked.content[0]!.text, "Rate limited: 6 messages per minute per room. Try again in 60 seconds.");
    assert.equal(s.calls.length, before);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "room-b", text: text() })), false);
  });

  it("uses a sliding window and doesn't count rejected calls", async () => {
    const s = setup({ APOLLO_MCP_LIMIT_MESSAGES_PER_ROOM_PER_MINUTE: "2" });
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: text() })), false);
    s.advance(20_000);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: text() })), false);
    s.advance(10_000);
    const blocked = await s.call("apollo_send_message", { roomId: "a", text: text() });
    assert.match(blocked.content[0]!.text, /Try again in 30 seconds/);
    s.advance(29_999);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: text() })), true);
    s.advance(1);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: text() })), false);
    const again = await s.call("apollo_send_message", { roomId: "a", text: text() });
    assert.equal(limited(again), true);
    assert.match(again.content[0]!.text, /Try again in 20 seconds/);
  });

  it("limits messages overall and groups room, user and username aliases", async () => {
    const s = setup({ APOLLO_MCP_LIMIT_NEW_RECIPIENTS_PER_HOUR: "100" }, {
      rooms: [{ id: "dm", members: [{ id: "u1", username: "alice" }], messages: [] }],
      friends: [{ id: "u1", username: "alice" }],
    });
    for (let i = 0; i < 2; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "dm", text: text() })), false);
      assert.equal(limited(await s.call("apollo_send_message", { userId: "u1", text: text() })), false);
      assert.equal(limited(await s.call("apollo_send_message", { username: "@Alice", text: text() })), false);
    }
    assert.match((await s.call("apollo_send_message", { roomId: "dm", text: text() })).content[0]!.text, /per room/);
    for (let i = 0; i < 14; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "r" + i, text: text() })), false);
    }
    const blocked = await s.call("apollo_send_message", { roomId: "another", text: text() });
    assert.match(blocked.content[0]!.text, /20 messages per minute overall/);
  });

  it("rejects identical normalized text across rooms after three sends in ten minutes", async () => {
    const s = setup();
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: "Hello   World" })), false);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "b", text: " hello world " })), false);
    assert.equal(limited(await s.call("apollo_reply_to_note", { roomId: "c", noteId: "n", text: "HELLO\nWORLD" })), false);
    const blocked = await s.call("apollo_edit_message", { roomId: "a", messageSeq: 1, text: "hello world" });
    assert.equal(blocked.content[0]!.text, "Rate limited: 3 identical messages per 10 minutes. Try again in 600 seconds.");
    for (let i = 0; i < 3; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "gif" + i, gifID: "same" })), false);
    }
    s.advance(10 * 60_000);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: "hello world" })), false);
  });

  it("limits new recipients per hour and treats recipients as new again after 24 hours", async () => {
    const s = setup({ APOLLO_MCP_LIMIT_MESSAGES_PER_MINUTE: "100" });
    for (let i = 0; i < 15; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "r" + i, text: text() })), false);
    }
    const blocked = await s.call("apollo_send_message", { userId: "new-user", text: text() });
    assert.equal(blocked.content[0]!.text, "Rate limited: 15 new recipients per hour. Try again in 3600 seconds.");
    assert.equal(s.calls.includes("createRoom"), false);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "r0", text: text() })), false);

    s.advance(60 * 60_000);
    assert.equal(limited(await s.call("apollo_send_message", { userId: "new-user", text: text() })), false);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "room-from-new-user", text: text() })), false);

    s.advance(24 * 60 * 60_000);
    for (let i = 0; i < 14; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "x" + i, text: text() })), false);
    }
    // r0 hasn't been messaged for more than 24 hours, so it is new again.
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "r0", text: text() })), false);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "r1", text: text() })), true);
  });

  it("counts multi-recipient story sends per recipient atomically", async () => {
    const s = setup({ APOLLO_MCP_LIMIT_NEW_RECIPIENTS_PER_HOUR: "3" });
    const blocked = await s.call("apollo_send_story", { storyId: "s", userIds: ["a", "b", "c", "d"] });
    assert.equal(limited(blocked), true);
    assert.equal(s.calls.length, 0);
    assert.equal(limited(await s.call("apollo_send_story", { storyId: "s", userIds: ["a", "b", "c"] })), false);
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "d", text: text() })), true);
  });

  it("limits friend requests and other writes separately, and leaves reads unlimited", async () => {
    const s = setup();
    for (let i = 0; i < 20; i++) {
      assert.equal(limited(await s.call("apollo_add_friend", { userId: "u" + i })), false);
    }
    assert.match((await s.call("apollo_add_friend", { userId: "last" })).content[0]!.text, /20 friend requests per hour/);
    for (let i = 0; i < 30; i++) {
      assert.equal(limited(await s.call("apollo_react_message", { messageSeq: i + 1, reaction: "x" })), false);
    }
    assert.match((await s.call("apollo_set_note", { text: "note" })).content[0]!.text, /30 other writes per minute/);
    for (let i = 0; i < 100; i++) {
      assert.equal(limited(await s.call("apollo_get_me")), false);
    }
    assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: text() })), false);
    s.advance(60_000);
    assert.equal(limited(await s.call("apollo_set_note", { text: "note" })), false);
    s.advance(59 * 60_000);
    assert.equal(limited(await s.call("apollo_add_friend", { userId: "later" })), false);
  });

  it("wraps every write tool", async () => {
    const s = setup({
      APOLLO_MCP_LIMIT_MESSAGES_PER_MINUTE: "1",
      APOLLO_MCP_LIMIT_FRIEND_REQUESTS_PER_HOUR: "1",
      APOLLO_MCP_LIMIT_OTHER_WRITES_PER_MINUTE: "1",
    });
    await s.call("apollo_send_message", { roomId: "a", text: text() });
    await s.call("apollo_add_friend", { userId: "a" });
    await s.call("apollo_set_note", { text: "a" });
    const reads = new Set<string>(PHASE1_READ_ONLY_TOOL_NAMES);
    const before = s.calls.length;
    for (const name of s.session().keys()) {
      if (reads.has(name)) continue;
      assert.equal(limited(await s.call(name, { roomId: "b" })), true, name);
    }
    assert.equal(s.calls.length, before);
  });

  it("can disable all limits or individual limits through the environment", async () => {
    const s = setup({ APOLLO_MCP_RATE_LIMITS: "off" });
    for (let i = 0; i < 40; i++) {
      assert.equal(limited(await s.call("apollo_send_message", { roomId: "a", text: "same" })), false);
      assert.equal(limited(await s.call("apollo_add_friend", { userId: "a" })), false);
    }
    const partial = setup({ APOLLO_MCP_LIMIT_DUPLICATE_MESSAGES: "off" });
    for (let i = 0; i < 6; i++) {
      assert.equal(limited(await partial.call("apollo_send_message", { roomId: "a", text: "same" })), false);
    }
    assert.equal(limited(await partial.call("apollo_send_message", { roomId: "a", text: "same" })), true);
  });

  it("shares the default limiter across separate HTTP sessions", async () => {
    const s = setup();
    sharedWriteRateLimiter().reset();
    const handle = createApolloHttpServer({
      createMcpServer: () => {
        const server = new McpServer({ name: "test", version: "1" });
        registerApolloTools(server, s.client);
        return server;
      },
    });
    await new Promise<void>((resolve) => handle.server.listen(0, "127.0.0.1", resolve));
    const port = (handle.server.address() as AddressInfo).port;
    let id = 0;
    const rpc = async (method: string, params: unknown, session?: string) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (session) headers["Mcp-Session-Id"] = session;
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      const raw = await response.text();
      const data = raw.startsWith("{")
        ? raw
        : raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      return { session: response.headers.get("mcp-session-id") ?? session, body: JSON.parse(data) as { result: Result } };
    };
    try {
      const init = { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } };
      const a = await rpc("initialize", init);
      const b = await rpc("initialize", init);
      assert.ok(a.session && b.session && a.session !== b.session);
      for (let i = 0; i < 3; i++) {
        const r = await rpc("tools/call", { name: "apollo_send_message", arguments: { roomId: "room-a", text: "duplicate" } }, i === 2 ? b.session : a.session);
        assert.equal(limited(r.body.result), false);
      }
      const blocked = await rpc("tools/call", { name: "apollo_send_message", arguments: { roomId: "room-b", text: "DUPLICATE" } }, b.session);
      assert.equal(limited(blocked.body.result), true);
    } finally {
      sharedWriteRateLimiter().reset();
      await handle.close();
      handle.server.closeAllConnections();
      await new Promise<void>((resolve) => handle.server.close(() => resolve()));
    }
  });
});
