import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type FetchLike, type Note } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PHASE1_READ_ONLY_TOOL_NAMES, PHASE2_MUTATING_TOOL_NAMES, registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ text: string }> };
type Registered = {
  schema: Record<string, { safeParse: (value: unknown) => { success: boolean } }>;
  annotations: Record<string, unknown>;
  description: string;
  cb: (args: Record<string, unknown>) => Promise<Result>;
};

describe("apollo-mcp notes (offline mocked fetch)", () => {
  it("lists, sets, and votes on notes with correct read-only separation", async () => {
    const own: Note = { id: "n-1", owner: "u-1", text: "hello", expires: 1798662089, score: 0, vote: 0 };
    const friend: Note = { id: "n-2", owner: "u-2", text: "hi", expires: 1798662100, score: 0, vote: 0 };
    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    let conflict = false;
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seen.push({
        method: init?.method ?? "GET",
        url,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (url.endsWith("/state")) return new Response(JSON.stringify({ notes: [own, friend] }));
      if (url.endsWith("/me/note")) {
        if (conflict) {
          return new Response(JSON.stringify({ error: "Your note changed. Reopen it to try again." }), { status: 409 });
        }
        return new Response(JSON.stringify({ note: own }));
      }
      if (url.endsWith("/notes/n-2/vote")) return new Response(JSON.stringify({ score: 1, vote: 1 }));
      if (url.endsWith("/notes/n-1/vote")) {
        return new Response(JSON.stringify({ error: "That note is no longer available" }), { status: 404 });
      }
      throw new Error("Unexpected mocked URL: " + url);
    };
    const client = new ApolloClient({ token: "test-token", fetch: mockFetch });

    const collect = (readOnly: boolean) => {
      const tools = new Map<string, Registered>();
      const fakeServer = {
        tool(
          name: string,
          description: string,
          schema: Registered["schema"],
          annotations: Record<string, unknown>,
          cb: Registered["cb"],
        ) {
          tools.set(name, { schema, annotations, description, cb });
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(fakeServer, client);
      else registerApolloTools(fakeServer, client);
      return tools;
    };

    const readOnly = collect(true);
    assert.equal(readOnly.get("apollo_list_notes")?.annotations.readOnlyHint, true);
    assert.equal(readOnly.has("apollo_set_note"), false);
    assert.equal(readOnly.has("apollo_vote_note"), false);
    assert.ok((PHASE1_READ_ONLY_TOOL_NAMES as readonly string[]).includes("apollo_list_notes"));
    assert.ok((PHASE2_MUTATING_TOOL_NAMES as readonly string[]).includes("apollo_set_note"));
    assert.ok((PHASE2_MUTATING_TOOL_NAMES as readonly string[]).includes("apollo_vote_note"));

    const listed = await readOnly.get("apollo_list_notes")!.cb({});
    assert.deepEqual(JSON.parse(listed.content[0]!.text), { count: 2, notes: [own, friend] });

    const all = collect(false);
    const set = all.get("apollo_set_note")!;
    const vote = all.get("apollo_vote_note")!;
    assert.equal(set.annotations.readOnlyHint, false);
    assert.equal(vote.annotations.readOnlyHint, false);
    assert.equal(set.schema.text!.safeParse("a".repeat(60)).success, true);
    assert.equal(set.schema.text!.safeParse("a".repeat(61)).success, false);
    assert.equal(set.schema.text!.safeParse("").success, false);
    assert.equal(set.schema.text!.safeParse(" ").success, false);
    for (const value of [1, -1, 0]) assert.equal(vote.schema.vote!.safeParse(value).success, true);
    assert.equal(vote.schema.vote!.safeParse(2).success, false);
    assert.match(vote.description, /unverified/);

    assert.deepEqual(JSON.parse((await set.cb({ text: "hello" })).content[0]!.text), { note: own });
    assert.deepEqual(JSON.parse((await vote.cb({ noteId: "n-2", vote: 1 })).content[0]!.text), {
      noteId: "n-2",
      score: 1,
      vote: 1,
    });
    assert.deepEqual(
      seen.slice(1).map((call) => ({ method: call.method, path: new URL(call.url).pathname, body: call.body })),
      [
        { method: "POST", path: "/me/note", body: { text: "hello" } },
        { method: "POST", path: "/notes/n-2/vote", body: { vote: 1 } },
      ],
    );

    conflict = true;
    const failedSet = await set.cb({ text: "again" });
    assert.equal(failedSet.isError, true);
    assert.match(failedSet.content[0]!.text, /A note already exists/);
    const failedVote = await vote.cb({ noteId: "n-1", vote: 1 });
    assert.equal(failedVote.isError, true);
    assert.match(failedVote.content[0]!.text, /That note is no longer available/);
  });
});

describe("apollo-mcp delete note (offline mocked fetch)", () => {
  it("apollo_delete_note deletes the note and is excluded from read-only mode", async () => {
    let fail = false;
    const calls: Array<{ method: string | undefined; url: string; body: unknown }> = [];
    const client = new ApolloClient({
      token: "test-token",
      fetch: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        calls.push({ method: init?.method, url, body: JSON.parse(String(init?.body)) });
        return fail
          ? new Response(JSON.stringify({ error: "Check your note." }), { status: 400 })
          : new Response(JSON.stringify({ ok: true }));
      },
    });
    const collect = (readOnly: boolean) => {
      const tools = new Map<string, Registered>();
      const server = {
        tool(name: string, description: string, schema: Registered["schema"], annotations: Record<string, unknown>, cb: Registered["cb"]) {
          tools.set(name, { schema, annotations, description, cb });
        },
      } as unknown as McpServer;
      if (readOnly) registerApolloReadTools(server, client);
      else registerApolloTools(server, client);
      return tools;
    };
    assert.equal(collect(true).has("apollo_delete_note"), false);
    assert.ok((PHASE2_MUTATING_TOOL_NAMES as readonly string[]).includes("apollo_delete_note"));
    const del = collect(false).get("apollo_delete_note")!;
    assert.equal(del.annotations.readOnlyHint, false);
    assert.equal(del.annotations.destructiveHint, true);
    assert.equal(del.schema.noteId!.safeParse("").success, false);
    assert.equal(del.schema.noteId!.safeParse(" ").success, false);

    const result = await del.cb({ noteId: "n-1" });
    assert.deepEqual(JSON.parse(result.content[0]!.text), { noteId: "n-1", ok: true });
    assert.equal(calls[0]?.method, "POST");
    assert.equal(new URL(calls[0]!.url).pathname, "/me/note");
    assert.deepEqual(calls[0]?.body, { remove: "n-1" });

    fail = true;
    const failed = await del.cb({ noteId: "n-1" });
    assert.equal(failed.isError, true);
    assert.match(failed.content[0]!.text, /Check your note/);
  });
});
