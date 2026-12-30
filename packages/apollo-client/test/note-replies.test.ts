
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type FetchLike, type MessageNoteReply } from "../src/index.js";

const room = "11111111-1111-4111-8111-111111111111";
const note = "22222222-2222-4222-8222-aaaaaaaaaaaa";

describe("ApolloClient note replies (offline mocked fetch)", () => {
  it("sends noteReply as a string on the normal message route", async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push({ method: init?.method ?? "GET", path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ ok: true, seq: 42 }));
      },
    });
    assert.deepEqual(await client.replyToNote(room.toUpperCase(), note.toUpperCase(), { text: "[test] reply", clientID: "c1" }), { ok: true, seq: 42 });
    assert.deepEqual(calls[0], {
      method: "POST",
      path: "/rooms/" + room,
      body: { text: "[test] reply", clientID: "c1", noteReply: note, requestReceipts: true, autoRead: false },
    });
    await client.replyToNote(room, note, { text: "again" });
    assert.match(String(calls[1]!.body.clientID), /^[0-9a-f-]{36}$/);
  });

  it("preserves received note references in state and history", async () => {
    const ref: MessageNoteReply = { id: note };
    const messages = [
      { seq: 42, sender: "u1", created: 1, text: "[test] reply", noteReply: ref },
      { seq: 43, sender: "u1", created: 2, text: 'Replying to your note: "hello"' },
    ];
    const fetch: FetchLike = async (input) => {
      const path = new URL(String(input)).pathname;
      return new Response(JSON.stringify(path === "/state" ? { rooms: [{ id: room, members: [], messages }] } : { messages }));
    };
    const client = new ApolloClient({ token: "tok", fetch });
    const history = await client.getRoomHistory(room, { before: 44 });
    assert.deepEqual(history.messages[0]!.noteReply, ref);
    assert.equal(history.messages[1]!.noteReply, undefined);
    const rooms = await client.listRooms();
    assert.deepEqual(rooms[0]!.messages[0]!.noteReply, ref);
    assert.equal(rooms[0]!.messages[1]!.noteReply, undefined);
  });

  it("rejects invalid input without sending and surfaces API errors without falling back", async () => {
    let calls = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return new Response(JSON.stringify({ error: "Choose a note and enter a reply." }), { status: 400 });
      },
    });
    await assert.rejects(client.replyToNote(room, "", { text: "hi" }));
    await assert.rejects(client.replyToNote("", note, { text: "hi" }));
    await assert.rejects(client.replyToNote(room, note, { text: " " }));
    assert.equal(calls, 0);
    await assert.rejects(client.replyToNote(room, note, { text: "hi" }), /Choose a note and enter a reply/);
    assert.equal(calls, 1);
  });
});
