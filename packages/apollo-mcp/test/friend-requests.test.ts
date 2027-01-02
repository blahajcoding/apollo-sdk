import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerApolloReadTools } from "../src/tools.js";

type Tool = { annotations: Record<string, unknown>; cb: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> };

describe("apollo-mcp friend requests (offline mocked fetch)", () => {
  function setup(state: unknown, status = 200) {
    const calls: string[] = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
        return new Response(JSON.stringify(state), { status });
      },
    });
    const tools = new Map<string, Tool>();
    const server = {
      tool(name: string, _description: string, _schema: unknown, annotations: Record<string, unknown>, cb: Tool["cb"]) {
        tools.set(name, { annotations, cb });
      },
    } as unknown as McpServer;
    registerApolloReadTools(server, client);
    return { client, calls, tool: tools.get("apollo_list_friend_requests")! };
  }

  it("returns incoming and outgoing requests using only GET /state", async () => {
    const { client, calls, tool } = setup({
      incoming: [
        { id: "u1", username: "one", name: "One", age: 30 },
        { id: "u2", username: "two", name: "Two" },
        { id: "u3", username: "three", name: "Three", created: 50 },
      ],
      outgoing: [{ id: "u4", username: "four", name: null }],
      notifications: [
        { id: 1, kind: "request", actor: "u1", created: 100 },
        { id: 2, kind: "request", actor: "u1", created: 200 },
        { id: 3, kind: "message", actor: "u2", created: 300 },
        { id: 4, kind: "request", actor: "u4", created: 400 },
        { id: 5, kind: "request", actor: "gone", created: 500 },
      ],
    });
    const expected = {
      incoming: [
        { userId: "u1", username: "one", name: "One", created: 200 },
        { userId: "u2", username: "two", name: "Two" },
        { userId: "u3", username: "three", name: "Three", created: 50 },
      ],
      outgoing: [{ userId: "u4", username: "four", name: null }],
    };
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.deepEqual(JSON.parse((await tool.cb({})).content[0]!.text), expected);
    assert.deepEqual(await client.listFriendRequests({ forceRefresh: true }), expected);
    assert.deepEqual(calls, ["GET /state", "GET /state"]);
  });

  it("returns empty lists when there are no requests and reports API errors", async () => {
    const empty = setup({ incoming: [] });
    assert.deepEqual(JSON.parse((await empty.tool.cb({})).content[0]!.text), { incoming: [], outgoing: [] });
    const failed = setup({ error: "Session expired." }, 401);
    const result = await failed.tool.cb({});
    assert.equal(result.isError, true);
  });
});
