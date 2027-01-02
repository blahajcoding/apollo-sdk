import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ALL_TOOL_NAMES,
  PHASE1_READ_ONLY_TOOL_NAMES,
  PHASE2_MUTATING_TOOL_NAMES,
  registerApolloReadTools,
  registerApolloTools,
} from "../src/tools.js";

type Tool = {
  description: string;
  schema: Record<string, unknown>;
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>;
};

describe("apollo-mcp ending sessions (offline mocked fetch)", () => {
  it("offers only single-session and other-session sign-out, and only in writable mode", async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push({
          path: new URL(String(input)).pathname,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        return new Response(JSON.stringify({}));
      },
    });
    const collect = (readOnly: boolean) => {
      const tools = new Map<string, Tool>();
      const server = {
        tool(name: string, description: string, schema: Record<string, unknown>, annotations: Record<string, unknown>, cb: Tool["cb"]) {
          tools.set(name, { description, schema, annotations, cb });
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(server, client);
      else registerApolloTools(server, client);
      return tools;
    };
    const read = collect(true);
    const all = collect(false);
    for (const name of ["apollo_end_session", "apollo_sign_out_other_sessions"]) {
      assert.equal(read.has(name), false);
      assert.equal((PHASE1_READ_ONLY_TOOL_NAMES as readonly string[]).includes(name), false);
      assert.equal((PHASE2_MUTATING_TOOL_NAMES as readonly string[]).includes(name), true);
      assert.equal((ALL_TOOL_NAMES as readonly string[]).includes(name), true);
      const tool = all.get(name)!;
      assert.match(tool.description, /Signs .* out of Apollo/);
      assert.match(tool.description, /client-only/);
      assert.equal(tool.annotations.readOnlyHint, false);
      assert.equal(tool.annotations.destructiveHint, true);
    }
    const one = all.get("apollo_end_session")!;
    const other = all.get("apollo_sign_out_other_sessions")!;
    assert.deepEqual(Object.keys(one.schema), ["sessionId"]);
    assert.deepEqual(Object.keys(other.schema), []);

    await assert.rejects(one.cb({ sessionId: "s", all: true }));
    await assert.rejects(one.cb({ sessionId: "" }));
    await assert.rejects(other.cb({ all: true }));
    assert.equal(calls.length, 0);

    await one.cb({ sessionId: "s1" });
    await other.cb({});
    assert.deepEqual(calls, [
      { path: "/sessions/end", method: "POST", body: { id: "s1" } },
      { path: "/sessions/end", method: "POST", body: { others: true } },
    ]);
  });
});
