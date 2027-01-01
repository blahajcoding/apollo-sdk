
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "../src/index.js";

const original = "1B6BAB45-596F-4E27-B97D-4720EB4A64A6";

describe("ApolloClient story reshares and sessions (offline mocked fetch)", () => {
  it("posts the build 65 reshare body and returns the created story", async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push({
          method: init?.method ?? "GET",
          path: new URL(String(input)).pathname,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({
          id: "a98642ed-29f6-4086-9dc2-08a055b3f27b",
          created: 1798782507,
          isPublic: true,
          mentions: [],
        }));
      },
    });
    const created = await client.reshareStory({
      original,
      text: "[test]",
      public: true,
      clientID: "53FB1AE8-7B9D-4703-A519-440E977A1426",
    });
    assert.equal(created.id, "a98642ed-29f6-4086-9dc2-08a055b3f27b");
    assert.deepEqual(calls[0], {
      method: "POST",
      path: "/story-reshares",
      body: {
        original: original.toLowerCase(),
        text: "[test]",
        public: true,
        clientID: "53fb1ae8-7b9d-4703-a519-440e977a1426",
      },
    });
    await client.reshareStory({ original, public: false });
    assert.equal(calls[1]!.body.text, "");
    assert.equal(calls[1]!.body.public, false);
    assert.match(String(calls[1]!.body.clientID), /^[0-9a-f-]{36}$/);
  });

  it("rejects a missing original or audience without sending", async () => {
    let calls = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return new Response(JSON.stringify({ error: "Choose an original story and an audience." }), { status: 400 });
      },
    });
    await assert.rejects(client.reshareStory({ original: " ", public: true }), /original story id/);
    await assert.rejects(client.reshareStory({ original, public: undefined as unknown as boolean }), /boolean audience/);
    assert.equal(calls, 0);
    await assert.rejects(client.reshareStory({ original, public: false }), /Choose an original story and an audience/);
    assert.equal(calls, 1);
  });

  it("lists sessions with GET /sessions", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push({ method: init?.method ?? "GET", path: new URL(String(input)).pathname });
        return new Response(JSON.stringify({ currentExpires: 1801104043, sessions: [], more: false }));
      },
    });
    assert.deepEqual(await client.listSessions(), { currentExpires: 1801104043, sessions: [], more: false });
    assert.deepEqual(calls, [{ method: "GET", path: "/sessions" }]);
  });
});
