
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ALL_TOOL_NAMES, registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ text: string }> };

describe("apollo-mcp story reshares and sessions (offline mocked fetch)", () => {
  it("registers the new tools and sends the reshare body", async () => {
    assert.ok(ALL_TOOL_NAMES.includes("apollo_reshare_story"));
    assert.ok(ALL_TOOL_NAMES.includes("apollo_list_sessions"));
    assert.equal(ALL_TOOL_NAMES.length, 94);

    const calls: Array<{ path: string; method: string; body?: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
        calls.push({ path, method: init?.method ?? "GET", ...(body !== undefined ? { body } : {}) });
        if (path === "/sessions") {
          return new Response(JSON.stringify({ currentExpires: 1, sessions: [], more: false }));
        }
        return new Response(JSON.stringify({ id: "story", created: 2, isPublic: false, mentions: [] }));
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
    const read = collect(true);
    const all = collect(false);
    assert.equal(read.has("apollo_reshare_story"), false);
    assert.equal(read.has("apollo_list_sessions"), true);
    const listed = await read.get("apollo_list_sessions")!({});
    assert.match(listed.content[0]!.text, /"sessions"/);
    const reshared = await all.get("apollo_reshare_story")!({
      original: "1B6BAB45-596F-4E27-B97D-4720EB4A64A6",
      text: "[test]",
      public: true,
      clientID: "client-1",
    });
    assert.match(reshared.content[0]!.text, /"id": "story"/);
    assert.deepEqual(calls.find((c) => c.path === "/story-reshares"), {
      path: "/story-reshares",
      method: "POST",
      body: {
        original: "1b6bab45-596f-4e27-b97d-4720eb4a64a6",
        text: "[test]",
        public: true,
        clientID: "client-1",
      },
    });
  });
});
