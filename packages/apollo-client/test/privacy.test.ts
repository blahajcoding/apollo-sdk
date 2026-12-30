import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, type FetchLike, type PrivacyAudience } from "../src/index.js";

function setup() {
  const state = {
    profilePrivacy: { age: "everyone", bio: "everyone", friendCount: "everyone", messages: "friends" } as Record<string, unknown>,
    chatActivity: { typing: true, receipts: true },
    blast: { muted: false },
  };
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const control = { failNext: false, missing: false };
  const fetch: FetchLike = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
    if (path === "/state") return new Response(JSON.stringify(control.missing ? {} : state));
    if (control.failNext) {
      control.failNext = false;
      return new Response(JSON.stringify({ error: "Check the profile privacy settings." }), { status: 400 });
    }
    if (path === "/me/privacy") {
      state.profilePrivacy = body;
      return new Response(JSON.stringify({ profilePrivacy: state.profilePrivacy }));
    }
    if (path === "/me/chat") {
      state.chatActivity = body;
      return new Response(JSON.stringify({ chatActivity: state.chatActivity }));
    }
    if (path === "/me/blasts") {
      state.blast = { muted: body.muted };
      return new Response(JSON.stringify(state.blast));
    }
    throw new Error("Unexpected path: " + path);
  };
  return { client: new ApolloClient({ token: "tok", fetch }), state, calls, control };
}

describe("ApolloClient privacy and settings (offline mocked fetch)", () => {
  it("reads privacy and merges partial updates into a full privacy object", async () => {
    const { client, state, calls } = setup();
    assert.deepEqual(await client.getPrivacy(), state.profilePrivacy);
    await client.pollState({ ignoreCachedEtag: true });

    // A change made elsewhere must be preserved.
    state.profilePrivacy = { ...state.profilePrivacy, friendCount: "friends" };
    const updated = await client.setPrivacy({ bio: "nobody" });
    const expected = { age: "everyone", bio: "nobody", friendCount: "friends", messages: "friends" };
    assert.deepEqual(updated, expected);
    assert.deepEqual(calls.at(-1), { method: "POST", path: "/me/privacy", body: expected });

    for (const value of ["everyone", "friends", "nobody"] as PrivacyAudience[]) {
      const all = { age: value, bio: value, friendCount: value, messages: value };
      assert.deepEqual(await client.setPrivacy(all), all);
    }
  });

  it("serializes concurrent partial updates and recovers after an API error", async () => {
    const { client, state, control } = setup();
    await Promise.all([
      client.setPrivacy({ age: "nobody" }),
      client.setPrivacy({ messages: "nobody" }),
      client.setChatPreferences({ typing: false }),
      client.setChatPreferences({ receipts: false }),
    ]);
    assert.deepEqual(state.profilePrivacy, { age: "nobody", bio: "everyone", friendCount: "everyone", messages: "nobody" });
    assert.deepEqual(state.chatActivity, { typing: false, receipts: false });

    control.failNext = true;
    await assert.rejects(() => client.setPrivacy({ bio: "friends" }), ApolloApiError);
    assert.equal((await client.setPrivacy({ bio: "nobody" })).bio, "nobody");
  });

  it("reads and updates chat preferences and blast muting", async () => {
    const { client, calls } = setup();
    assert.deepEqual(await client.getChatPreferences(), { typing: true, receipts: true });
    assert.deepEqual(await client.setChatPreferences({ receipts: false }), { typing: true, receipts: false });
    assert.deepEqual(calls.at(-1), { method: "POST", path: "/me/chat", body: { typing: true, receipts: false } });
    assert.deepEqual(await client.getChatPreferences(), { typing: true, receipts: false });

    assert.equal(await client.getBlastsMuted(), false);
    assert.equal(await client.setBlastsMuted(true), true);
    assert.deepEqual(calls.at(-1), { method: "POST", path: "/me/blasts", body: { muted: true } });
    assert.equal(await client.getBlastsMuted(), true);
    assert.equal(await client.setBlastsMuted(false), false);
  });

  it("rejects invalid input and does not write when current settings are unavailable", async () => {
    const { client, calls, control } = setup();
    await assert.rejects(() => client.setPrivacy({ age: "private" } as never), /everyone, friends, or nobody/);
    await assert.rejects(() => client.setPrivacy({ unknown: "friends" } as never), /does not support/);
    await assert.rejects(() => client.setChatPreferences({ typing: "yes" } as never), /boolean/);
    await assert.rejects(() => client.setBlastsMuted("yes" as never), /boolean/);
    assert.equal(calls.length, 0);

    control.missing = true;
    await assert.rejects(() => client.setPrivacy({ age: "nobody" }), /missing or invalid privacy/);
    await assert.rejects(() => client.setChatPreferences({ typing: false }), /missing or invalid chat/);
    await assert.rejects(() => client.getBlastsMuted(), /missing or invalid blast/);
    assert.ok(calls.every((call) => call.method === "GET"));
  });
});
