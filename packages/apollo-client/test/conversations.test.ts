import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type FetchLike } from "../src/index.js";

const room = "8f292cf6-05da-4d13-9ec4-931b2472253d";
const marker = "EA5F5D73-8CD6-46A3-B7C7-EBEDEC5F22C2";

describe("ApolloClient conversation controls (offline mocked fetch)", () => {
  it("sends pin, mute, unread, read, clear, and block requests", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const fetch: FetchLike = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
      if (path.endsWith("/pin")) {
        const pinned = (body as { pinned: boolean }).pinned;
        return new Response(JSON.stringify({ pins: pinned ? [{ room, priority: 7 }] : [] }));
      }
      if (path.endsWith("/notifications")) {
        return new Response(JSON.stringify({ ok: true, mutedUntil: (body as { until: number }).until }));
      }
      if (path === "/state") return new Response(JSON.stringify({ blocked: [{ id: "u1", username: "juni" }], rooms: [] }));
      return new Response(JSON.stringify({ ok: true }));
    };
    const client = new ApolloClient({ token: "tok", fetch });
    assert.deepEqual(await client.pinChat(room.toUpperCase()), { pins: [{ room, priority: 7 }] });
    assert.deepEqual(await client.unpinChat(room), { pins: [] });
    assert.deepEqual(await client.muteChat(room), { ok: true, mutedUntil: -1 });
    assert.deepEqual(await client.muteChat(room, 1798603633), { ok: true, mutedUntil: 1798603633 });
    assert.deepEqual(await client.unmuteChat(room), { ok: true, mutedUntil: 0 });
    const unread = await client.markChatUnread(room, { through: 2949, marker });
    assert.equal(unread.marker, marker);
    assert.equal(unread.ok, true);
    const generated = await client.markChatUnread(room, { through: 2949 });
    assert.match(generated.marker, /^[0-9A-F-]{36}$/);
    await client.markChatRead(room, { through: 2949, reminder: marker });
    await client.markChatRead(room, { through: 2949 });
    await client.clearChat(room, 2949);
    await client.clearChat(room);
    await client.blockUser("USER-1");
    await client.unblockUser("user-1");
    assert.deepEqual(await client.listBlockedUsers(), [{ id: "u1", username: "juni" }]);

    assert.deepEqual(calls.slice(0, 5), [
      { method: "POST", path: `/rooms/${room}/pin`, body: { pinned: true } },
      { method: "POST", path: `/rooms/${room}/pin`, body: { pinned: false } },
      { method: "POST", path: `/rooms/${room}/notifications`, body: { until: -1 } },
      { method: "POST", path: `/rooms/${room}/notifications`, body: { until: 1798603633 } },
      { method: "POST", path: `/rooms/${room}/notifications`, body: { until: 0 } },
    ]);
    assert.deepEqual(calls[5], { method: "POST", path: `/rooms/${room}/unread`, body: { through: 2949, marker } });
    assert.deepEqual(calls[7], {
      method: "POST",
      path: `/rooms/${room}`,
      body: { action: "read", through: 2949, reminder: marker },
    });
    assert.deepEqual(calls[8], { method: "POST", path: `/rooms/${room}`, body: { action: "read", through: 2949 } });
    assert.deepEqual(calls[9], { method: "POST", path: `/rooms/${room}`, body: { action: "clear", through: 2949 } });
    assert.deepEqual(calls[10], { method: "POST", path: `/rooms/${room}`, body: { action: "clear" } });
    assert.deepEqual(calls[11], { method: "POST", path: "/blocks", body: { user: "user-1", blocked: true } });
    assert.deepEqual(calls[12], { method: "POST", path: "/blocks", body: { user: "user-1", blocked: false } });
  });

  it("rejects invalid input before sending", async () => {
    let calls = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return new Response(JSON.stringify({ ok: true }));
      },
    });
    await assert.rejects(() => client.pinChat(""), /roomId/);
    await assert.rejects(() => client.muteChat(room, 0), /unmuteChat/);
    await assert.rejects(() => client.markChatUnread(room, { through: -1 }), /through/);
    await assert.rejects(() => client.markChatUnread(room, { through: 1, marker: "nope" }), /UUID/);
    await assert.rejects(() => client.markChatRead(room, { through: 1.5 }), /through/);
    await assert.rejects(() => client.blockUser(" "), /userId/);
    assert.equal(calls, 0);
  });
});
