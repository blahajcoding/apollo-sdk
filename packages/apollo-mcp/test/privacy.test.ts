import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Tool = {
  schema: Record<string, { safeParse(v: unknown): { success: boolean } }>;
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
};

describe("apollo-mcp privacy and settings (offline mocked fetch)", () => {
  it("reads and changes privacy, chat preferences, and blast muting", async () => {
    const state = {
      profilePrivacy: { age: "everyone", bio: "everyone", friendCount: "everyone", messages: "friends" },
      chatActivity: { typing: true, receipts: true },
      blast: { muted: false },
    };
    const posts: Array<{ path: string; body: unknown }> = [];
    let fail = false;
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === "/state") return new Response(JSON.stringify(state));
        const body = JSON.parse(String(init?.body));
        posts.push({ path, body });
        if (fail) return new Response(JSON.stringify({ error: "Settings rejected." }), { status: 400 });
        if (path === "/me/privacy") {
          state.profilePrivacy = body;
          return new Response(JSON.stringify({ profilePrivacy: body }));
        }
        if (path === "/me/chat") {
          state.chatActivity = body;
          return new Response(JSON.stringify({ chatActivity: body }));
        }
        if (path === "/me/blasts") {
          state.blast = body;
          return new Response(JSON.stringify(body));
        }
        throw new Error("Unexpected path: " + path);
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
    const all = collect(false);
    assert.equal(ro.get("apollo_get_privacy")?.annotations.readOnlyHint, true);
    for (const name of ["apollo_set_privacy", "apollo_set_chat_preferences", "apollo_set_blasts_muted"]) {
      assert.equal(ro.has(name), false);
      assert.equal(all.get(name)?.annotations.readOnlyHint, false);
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await all.get(name)!.cb(args);
      return { error: result.isError === true, text: result.content[0]!.text };
    };

    assert.deepEqual(JSON.parse((await ro.get("apollo_get_privacy")!.cb({})).content[0]!.text), {
      profilePrivacy: state.profilePrivacy,
      chatActivity: state.chatActivity,
      blastsMuted: false,
    });

    const privacy = all.get("apollo_set_privacy")!;
    assert.equal(privacy.schema.bio!.safeParse("nobody").success, true);
    assert.equal(privacy.schema.bio!.safeParse("private").success, false);
    assert.equal(all.get("apollo_set_blasts_muted")!.schema.muted!.safeParse("true").success, false);

    assert.equal((await call("apollo_set_privacy")).error, true);
    assert.equal((await call("apollo_set_chat_preferences")).error, true);
    assert.equal(posts.length, 0);

    const full = { age: "everyone", bio: "friends", friendCount: "everyone", messages: "friends" };
    assert.deepEqual(JSON.parse((await call("apollo_set_privacy", { bio: "friends" })).text), { profilePrivacy: full });
    assert.deepEqual(JSON.parse((await call("apollo_set_chat_preferences", { typing: false })).text), {
      chatActivity: { typing: false, receipts: true },
    });
    assert.deepEqual(JSON.parse((await call("apollo_set_blasts_muted", { muted: true })).text), { blastsMuted: true });
    assert.deepEqual(posts, [
      { path: "/me/privacy", body: full },
      { path: "/me/chat", body: { typing: false, receipts: true } },
      { path: "/me/blasts", body: { muted: true } },
    ]);

    fail = true;
    for (const [name, args] of [
      ["apollo_set_privacy", { age: "nobody" }],
      ["apollo_set_chat_preferences", { receipts: false }],
      ["apollo_set_blasts_muted", { muted: false }],
    ] as const) {
      const result = await call(name, args);
      assert.equal(result.error, true);
      assert.match(result.text, /Settings rejected/);
    }
  });
});
