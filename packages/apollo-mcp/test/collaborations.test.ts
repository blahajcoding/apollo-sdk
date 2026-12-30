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

describe("apollo-mcp story collaborations and sharing (offline mocked fetch)", () => {
  it("maps every tool to its request and separates read-only tools", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    let fail = false;
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = JSON.parse(String(init?.body));
        calls.push({ path, body });
        if (fail) return new Response(JSON.stringify({ error: "Some friends can no longer receive this story." }), { status: 400 });
        if (path.endsWith("/response")) return new Response(JSON.stringify({ status: body.action === "revoke" ? "revoked" : body.action }));
        return new Response(JSON.stringify({
          recipients: body.recipients ?? ["friend-a"],
          sent: [],
          ...(body.mode === "invite" ? { remaining: 10 } : {}),
          isPublic: false,
        }));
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
    const cases: Array<[string, Record<string, unknown>, string, unknown, boolean]> = [
      ["apollo_get_story_collaborators", { storyId: "s" }, "recipients", { mode: "invite" }, true],
      ["apollo_get_story_share_recipients", { storyId: "s" }, "recipients", { mode: "share" }, true],
      ["apollo_invite_story_collaborators", { storyId: "s", userIds: ["u"] }, "share", { mode: "invite", recipients: ["u"] }, false],
      ["apollo_remove_story_collaborator", { storyId: "s", userId: "u" }, "response", { action: "revoke", person: "u" }, false],
      ["apollo_accept_story_collaboration", { storyId: "s" }, "response", { action: "join" }, false],
      ["apollo_hide_story_collaboration", { storyId: "s" }, "response", { action: "hide" }, false],
      ["apollo_send_story", { storyId: "s", userIds: ["u"] }, "share", { mode: "share", recipients: ["u"] }, false],
    ];
    for (const [name, args, suffix, body, readOnly] of cases) {
      assert.equal(ro.has(name), readOnly, name);
      const tool = all.get(name)!;
      assert.equal(tool.annotations.readOnlyHint, readOnly, name);
      const result = await tool.cb(args);
      assert.notEqual(result.isError, true, name);
      assert.deepEqual(calls.at(-1), { path: "/stories/s/" + suffix, body });
    }
    for (const name of ["apollo_invite_story_collaborators", "apollo_send_story"]) {
      assert.equal(all.get(name)!.schema.userIds!.safeParse([]).success, false);
      assert.equal(all.get(name)!.schema.userIds!.safeParse([""]).success, false);
    }
    assert.equal(
      all.get("apollo_invite_story_collaborators")!.schema.userIds!.safeParse(Array.from({ length: 11 }, (_, i) => String(i))).success,
      false,
    );
    fail = true;
    for (const [name, args] of cases) {
      const result = await all.get(name)!.cb(args);
      assert.equal(result.isError, true, name);
      assert.match(result.content[0]!.text, /can no longer receive/);
    }
  });
});
