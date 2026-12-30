
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ text: string }> };

describe("apollo-mcp note replies (offline mocked fetch)", () => {
  it("sends note replies only from the writable server and preserves markers when reading chats", async () => {
    const calls: Array<{ path: string; method: string; body?: unknown }> = [];
    let fail = false;
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
        calls.push({ path, method: init?.method ?? "GET", ...(body !== undefined ? { body } : {}) });
        if (path === "/state") {
          return new Response(JSON.stringify({ rooms: [{ id: "room", members: [], messages: [
            { seq: 42, sender: "user", created: 1, text: "[test] reply", noteReply: { id: "note" } },
          ] }] }));
        }
        if (fail) return new Response(JSON.stringify({ error: "Chat unavailable." }), { status: 404 });
        return new Response(JSON.stringify({ ok: true, seq: 42 }));
      },
    });
    const collect = (readOnly: boolean) => {
      const tools = new Map<string, (args: Record<string, unknown>) => Promise<Result>>();
      const server = {
        tool(name: string, _d: string, _s: unknown, _a: unknown, cb: (args: Record<string, unknown>) => Promise<Result>) {
          tools.set(name, cb);
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(server, client);
      else registerApolloTools(server, client);
      return tools;
    };
    const all = collect(false);
    const ro = collect(true);
    assert.equal(ro.has("apollo_reply_to_note"), false);
    const send = all.get("apollo_reply_to_note")!;
    assert.ok(send);
    const out = await send({ roomId: "ROOM", noteId: "NOTE", text: "[test] reply", clientID: "c1" });
    assert.equal(out.isError, undefined);
    assert.equal(JSON.parse(out.content[0]!.text).seq, 42);
    assert.deepEqual(calls[0], {
      path: "/rooms/room",
      method: "POST",
      body: { text: "[test] reply", clientID: "c1", noteReply: "note", requestReceipts: true, autoRead: false },
    });
    const chat = await ro.get("apollo_read_chat")!({ roomId: "room" });
    const parsed = JSON.stringify(JSON.parse(chat.content[0]!.text));
    assert.ok(parsed.includes('"noteReply":{"id":"note"}'), parsed);
    fail = true;
    const err = await send({ roomId: "room", noteId: "note", text: "[test] reply" });
    assert.equal(err.isError, true);
  });
});
