import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, parseGroupInviteCode, type FetchLike } from "../src/index.js";

const code = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("Apollo group invite links", () => {
  it("extracts the invitation UUID from supported link forms", () => {
    assert.equal(parseGroupInviteCode(code.toUpperCase()), code);
    assert.equal(parseGroupInviteCode("https://example.test/group#" + code), code);
    assert.equal(parseGroupInviteCode("friends://group/" + code), code);
  });

  it("rejects links without the fragment UUID", () => {
    assert.throws(() => parseGroupInviteCode("https://example.test/group"), /part after #/);
    assert.throws(() => parseGroupInviteCode("not a link"), /part after #/);
  });
});

describe("ApolloClient groups (offline mocked fetch)", () => {
  it("sends the recovered group requests", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const fetch: FetchLike = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
      if (path === "/rooms") return new Response(JSON.stringify({ id: "room-1" }));
      if (path === "/groups/preview") return new Response(JSON.stringify({ name: "Friends", count: 3, member: false }));
      if (path === "/groups/join") return new Response(JSON.stringify({ id: "room-1" }));
      if (path.endsWith("/invite")) return new Response(JSON.stringify({ code }));
      if (path.endsWith("/photo")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/jpeg" } });
      return new Response(JSON.stringify({ ok: true }));
    };
    const client = new ApolloClient({ token: "tok", fetch });
    assert.deepEqual(await client.createGroup(["FRIEND-A", "friend-b", "friend-a"]), { id: "room-1" });
    assert.deepEqual(await client.previewGroupInvite("https://example.test/g#" + code), { name: "Friends", count: 3, member: false });
    assert.deepEqual(await client.joinGroupInvite(code), { id: "room-1" });
    assert.deepEqual(await client.getGroupInviteLink("ROOM-1"), { code });
    await client.updateGroupDetails("room-1", { name: "[test] nib sdk", revision: 2, removePhoto: true });
    await client.addGroupMember("room-1", "FRIEND-A");
    await client.setGroupAccess("room-1", "replace", 2);
    await client.leaveGroup("room-1");
    const photo = await client.getGroupPhoto("room-1");
    assert.equal(photo.contentType, "image/jpeg");
    assert.deepEqual([...photo.data], [1, 2, 3]);
    assert.deepEqual(calls, [
      { method: "POST", path: "/rooms", body: { members: ["friend-a", "friend-b"] } },
      { method: "POST", path: "/groups/preview", body: { code } },
      { method: "POST", path: "/groups/join", body: { code } },
      { method: "GET", path: "/rooms/room-1/invite" },
      { method: "POST", path: "/rooms/room-1/details", body: { revision: 2, name: "[test] nib sdk", removePhoto: true } },
      { method: "POST", path: "/rooms/room-1/add", body: { friend: "friend-a" } },
      { method: "POST", path: "/rooms/room-1/access", body: { mode: "replace", revision: 2 } },
      { method: "POST", path: "/rooms/room-1/leave", body: {} },
      { method: "GET", path: "/rooms/room-1/photo" },
    ]);
  });

  it("rejects invalid group input before sending", async () => {
    let calls = 0;
    const client = new ApolloClient({ token: "tok", fetch: async () => { calls++; return new Response("{}"); } });
    await assert.rejects(() => client.createGroup(["only-one"]), /at least two/);
    await assert.rejects(() => client.setGroupAccess("room-1", "public" as never, 0), /open, close, or replace/);
    await assert.rejects(() => client.updateGroupDetails("room-1", { revision: 0, name: "x".repeat(51) }), /50 characters/);
    await assert.rejects(() => client.updateGroupDetails("room-1", { revision: 0, photo: "abc", removePhoto: true }), /together/);
    await assert.rejects(() => client.previewGroupInvite("https://example.test/group"), /part after #/);
    assert.equal(calls, 0);
  });
});
