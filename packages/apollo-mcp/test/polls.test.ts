import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PHASE2_MUTATING_TOOL_NAMES, registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ text: string }> };
type Tool = {
  schema: Record<string, { safeParse(value: unknown): { success: boolean } }>;
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<Result>;
};

describe("apollo-mcp story polls (offline mocked fetch)", () => {
  it("votes on polls and optionally includes poll results in story listings", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const story = {
      id: "s-1", author: "u-2", public: false, created: 1, viewed: false,
      poll: { question: "tea or coffee?", options: ["tea", "coffee"] },
    };
    const own = { ...story, id: "s-own", author: "u-1" };
    const unavailable = { ...story, id: "s-gone" };
    const plain = { id: "s-plain", author: "u-2", public: false, created: 1, viewed: false };
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const method = init?.method ?? "GET";
        calls.push({ method, path, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
        if (path === "/state") return new Response(JSON.stringify({ stories: [story, own, unavailable, plain] }));
        if (path === "/stories/s-1/poll" && method === "POST") {
          return new Response(JSON.stringify({ closed: false, choice: 1, counts: [0, 1] }));
        }
        if (path === "/stories/s-1/poll") return new Response(JSON.stringify({ closed: false }));
        if (path === "/stories/s-own/poll" && method === "GET") {
          return new Response(JSON.stringify({ closed: false, counts: [2, 3] }));
        }
        if (path === "/stories/s-own/poll") {
          return new Response(JSON.stringify({ error: "You can’t vote in your own poll." }), { status: 403 });
        }
        return new Response(JSON.stringify({ error: "Story not found." }), { status: 404 });
      },
    });
    const collect = (readOnly: boolean) => {
      const tools = new Map<string, Tool>();
      const server = {
        tool(name: string, _d: string, schema: Tool["schema"], annotations: Tool["annotations"], cb: Tool["cb"]) {
          tools.set(name, { schema, annotations, cb });
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(server, client);
      else registerApolloTools(server, client);
      return tools;
    };

    const ro = collect(true);
    assert.equal(ro.has("apollo_vote_poll"), false);
    const all = collect(false);
    const vote = all.get("apollo_vote_poll")!;
    assert.equal(vote.annotations.readOnlyHint, false);
    assert.ok((PHASE2_MUTATING_TOOL_NAMES as readonly string[]).includes("apollo_vote_poll"));
    for (const bad of [-1, 4, 0.5, "0"]) assert.equal(vote.schema.choice!.safeParse(bad).success, false);
    assert.equal(vote.schema.choice!.safeParse(0).success, true);

    assert.deepEqual(JSON.parse((await vote.cb({ storyId: "s-1", choice: 1 })).content[0]!.text), {
      storyId: "s-1", closed: false, choice: 1, counts: [0, 1],
    });
    assert.deepEqual(calls[0], { method: "POST", path: "/stories/s-1/poll", body: { choice: 1 } });
    const denied = await vote.cb({ storyId: "s-own", choice: 0 });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0]!.text, /own poll/);

    const list = ro.get("apollo_list_stories")!;
    calls.length = 0;
    const normal = JSON.parse((await list.cb({})).content[0]!.text);
    assert.deepEqual(normal.stories, [story, own, unavailable, plain]);
    assert.equal(calls.length, 1);

    calls.length = 0;
    const enriched = JSON.parse((await list.cb({ includePollResults: true })).content[0]!.text);
    assert.deepEqual(enriched.stories.map((s: { poll?: unknown }) => s.poll), [
      { ...story.poll, closed: false },
      { ...own.poll, closed: false, counts: [2, 3] },
      unavailable.poll,
      undefined,
    ]);
    assert.deepEqual(enriched.pollResultsErrors, [{ storyId: "s-gone", error: "Apollo API error (404 on /stories/s-gone/poll): Story not found." }]);
    assert.equal(calls.length, 4);
    assert.ok(calls.every((call) => call.method === "GET"));
  });
});
