import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Tool = {
  annotations: Record<string, unknown>;
  cb: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
};

describe("apollo-mcp groups (offline mocked fetch)", () => {
  it("maps group tools and keeps previews read-only", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
        calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
        if (path === "/groups/preview") return new Response(JSON.stringify({ name: null, count: 2, member: true }));
        if (path.endsWith("/photo")) return new Response(new Uint8Array([9]), { headers: { "Content-Type": "image/png" } });
        if (path === "/rooms") return new Response(JSON.stringify({ id: "room-1" }));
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
    const code = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    for (const name of ["apollo_preview_group_invite", "apollo_get_group_invite_link", "apollo_get_group_photo"]) {
      assert.equal(ro.get(name)?.annotations.readOnlyHint, true, name);
    }
    for (const name of ["apollo_create_group", "apollo_update_group_details", "apollo_add_group_member", "apollo_leave_group", "apollo_set_group_access", "apollo_join_group_invite"]) {
      assert.equal(ro.has(name), false, name);
      assert.equal(all.get(name)?.annotations.readOnlyHint, false, name);
    }
    const preview = await all.get("apollo_preview_group_invite")!.cb({ link: code });
    assert.deepEqual(JSON.parse(preview.content[0]!.text), { name: null, count: 2, member: true });
    await all.get("apollo_create_group")!.cb({ members: ["a", "b"] });
    await all.get("apollo_join_group_invite")!.cb({ link: code });
    await all.get("apollo_leave_group")!.cb({ roomId: "room-1" });
    await all.get("apollo_set_group_access")!.cb({ roomId: "room-1", mode: "open", revision: 1 });
    await all.get("apollo_add_group_member")!.cb({ roomId: "room-1", friendId: "friend" });
    await all.get("apollo_update_group_details")!.cb({ roomId: "room-1", revision: 1, name: "n" });
    const photo = JSON.parse((await all.get("apollo_get_group_photo")!.cb({ roomId: "room-1" })).content[0]!.text);
    assert.equal(photo.contentType, "image/png");
    assert.equal(photo.base64, Buffer.from([9]).toString("base64"));
    assert.deepEqual(calls.map((c) => c.method + " " + c.path), [
      "POST /groups/preview",
      "POST /rooms",
      "POST /groups/join",
      "POST /rooms/room-1/leave",
      "POST /rooms/room-1/access",
      "POST /rooms/room-1/add",
      "POST /rooms/room-1/details",
      "GET /rooms/room-1/photo",
    ]);
  });
});
