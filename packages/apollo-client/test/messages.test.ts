import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type FetchLike } from "../src/index.js";

const room = "8f292cf6-05da-4d13-9ec4-931b2472253d";
const story = "718a89fe-dd07-499d-b4ce-105be5a4b68c";

describe("ApolloClient story replies, edits, typing, activity (offline mocked fetch)", () => {
  it("sends the captured request shapes", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const fetch: FetchLike = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
      if (path.endsWith("/story")) return new Response(JSON.stringify({ ok: true, seq: 2957 }));
      if (path.endsWith("/activity")) return new Response(JSON.stringify({ latest: 2957, typing: {}, revision: 7, pulse: 1, seq: 2957, statuses: {} }));
      if (path.endsWith("/detail")) return new Response(JSON.stringify({ story: { id: story } }));
      if (path.endsWith("/view")) return new Response(JSON.stringify({ ok: true, viewCount: 30 }));
      return new Response(JSON.stringify({ ok: true }));
    };
    const client = new ApolloClient({ token: "tok", fetch });
    assert.deepEqual(await client.replyToStory(room.toUpperCase(), story.toUpperCase(), { text: "hi", clientID: "c1" }), { ok: true, seq: 2957 });
    await client.editMessage(2957, "[test] edited", { revision: 0, clientID: "11111111-1111-4111-8111-111111111111" });
    const typing = await client.setTyping(room, { active: true, nonce: "N1", after: 2957 });
    assert.equal(typing.nonce, "N1");
    await client.setTyping(room, { active: false, nonce: "N1" });
    assert.equal((await client.getChatActivity(room)).latest, 2957);
    assert.deepEqual(await client.getStoryDetail(story, { message: 2957 }), { story: { id: story } });
    await client.getStoryDetail(story);
    assert.deepEqual(await client.markStoryViewed(story), { ok: true, viewCount: 30 });

    assert.deepEqual(calls[0], {
      method: "POST",
      path: `/rooms/${room}/story`,
      body: { text: "hi", clientID: "c1", storyReply: story, requestReceipts: true, autoRead: false },
    });
    assert.deepEqual(calls[1], { method: "POST", path: "/messages/2957/edit", body: { clientID: "11111111-1111-4111-8111-111111111111", revision: 0, text: "[test] edited" } });
    assert.deepEqual(calls[2], { method: "POST", path: `/rooms/${room}/typing`, body: { active: true, nonce: "N1", after: 2957 } });
    assert.deepEqual(calls[3], { method: "POST", path: `/rooms/${room}/typing`, body: { active: false, nonce: "N1" } });
    assert.deepEqual(calls[4], { method: "GET", path: `/rooms/${room}/activity` });
    assert.deepEqual(calls[5], { method: "POST", path: `/stories/${story}/detail`, body: { message: 2957 } });
    assert.deepEqual(calls[6], { method: "POST", path: `/stories/${story}/detail`, body: {} });
    assert.deepEqual(calls[7], { method: "POST", path: `/stories/${story}/view`, body: {} });
  });

  it("rejects bad input before sending", async () => {
    let sent = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        sent++;
        return new Response(JSON.stringify({ ok: true }));
      },
    });
    await assert.rejects(client.replyToStory(room, story, { text: "  " }));
    await assert.rejects(client.replyToStory(room, "", { text: "hi" }));
    await assert.rejects(client.editMessage(0, "x"));
    await assert.rejects(client.editMessage("abc", "x"));
    await assert.rejects(client.editMessage(5, ""));
    await assert.rejects(client.setTyping(room, { active: "yes" as unknown as boolean }));
    assert.equal(sent, 0);
  });
});
