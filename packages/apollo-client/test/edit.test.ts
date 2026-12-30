import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient } from "../src/index.js";

function setup(config: {
  state?: Array<Record<string, unknown>>;
  history?: Array<Record<string, unknown>>;
  fail?: { status: number; error: string };
}) {
  const calls: Array<{ method: string; path: string; body?: any; userAgent: string | null }> = [];
  const client = new ApolloClient({
    token: "tok",
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init?.method ?? "GET", path, body, userAgent: new Headers(init?.headers).get("User-Agent") });
      if (path === "/state") return new Response(JSON.stringify({ rooms: [{ id: "room-1", revision: 11, messages: config.state ?? [] }] }));
      if (path.endsWith("/history")) return new Response(JSON.stringify({ revision: 11, messages: config.history ?? [] }));
      if (config.fail) return new Response(JSON.stringify({ error: config.fail.error }), { status: config.fail.status });
      return new Response(JSON.stringify({ ok: true, seq: 10, revision: body.revision + 1, replayed: false }));
    },
  });
  return { client, calls, edits: () => calls.filter((c) => c.path.endsWith("/edit")) };
}

describe("ApolloClient message editing", () => {
  it("looks up editCount from state and generates a fresh clientID", async () => {
    const s = setup({ state: [{ seq: 10, editCount: 2 }] });
    const result = await s.client.editMessage(10, "[test] one");
    await s.client.editMessage("10", "[test] two");
    assert.deepEqual(result, { ok: true, seq: 10, revision: 3, replayed: false });
    const edits = s.edits();
    assert.deepEqual(Object.keys(edits[0]!.body).sort(), ["clientID", "revision", "text"]);
    assert.equal(edits[0]!.body.revision, 2);
    assert.match(edits[0]!.body.clientID, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(edits[0]!.body.clientID, edits[1]!.body.clientID);
    assert.ok(s.calls.every((c) => c.userAgent === "curl/8.4.0"));
  });

  it("finds older messages in room history", async () => {
    const s = setup({ history: [{ seq: 10, editCount: 1 }] });
    await s.client.editMessage(10, "[test]");
    assert.deepEqual(s.calls.find((c) => c.path.endsWith("/history"))?.body, { before: 11 });
    assert.equal(s.edits()[0]!.body.revision, 1);

    const scoped = setup({ history: [{ seq: 10, revision: 3 }] });
    await scoped.client.editMessage(10, "[test]", { roomId: "ROOM-1" });
    assert.equal(scoped.edits()[0]!.body.revision, 3);
  });

  it("defaults to 0 without using the room revision", async () => {
    for (const config of [{ state: [{ seq: 10 }] }, {}]) {
      const s = setup(config);
      await s.client.editMessage(10, "[test]");
      assert.equal(s.edits()[0]!.body.revision, 0);
    }
  });

  it("sends explicit revision and reuses clientID for retries without lookup", async () => {
    const s = setup({ state: [{ seq: 10, editCount: 5 }] });
    const options = { revision: 4, clientID: "11111111-1111-4111-8111-111111111111" };
    await s.client.editMessage(10, "[test]", options);
    await s.client.editMessage(10, "[test]", options);
    assert.equal(s.calls.length, 2);
    assert.deepEqual(s.calls[0]!.body, { ...options, text: "[test]" });
    assert.deepEqual(s.calls[1]!.body, s.calls[0]!.body);
  });

  it("explains revision errors and leaves other errors unchanged", async () => {
    const s = setup({ fail: { status: 409, error: "Stale revision." } });
    await assert.rejects(s.client.editMessage(10, "[test]"), (err: unknown) => {
      assert.ok(err instanceof ApolloApiError);
      assert.equal(err.status, 409);
      assert.match(err.message, /Sent revision 0 \(default 0/);
      assert.match(err.message, /editCount/);
      return true;
    });
    const missing = setup({ fail: { status: 404, error: "Message unavailable." } });
    await assert.rejects(missing.client.editMessage(10, "[test]", { revision: 0 }), (err: unknown) => {
      assert.ok(err instanceof ApolloApiError);
      assert.equal(err.apiMessage, "Message unavailable.");
      return true;
    });
  });

  it("rejects invalid options before sending", async () => {
    const s = setup({});
    await assert.rejects(s.client.editMessage(10, "[test]", { revision: -1 }));
    await assert.rejects(s.client.editMessage(10, "[test]", { revision: 1.5 }));
    await assert.rejects(s.client.editMessage(10, "[test]", { clientID: "" }));
    assert.equal(s.calls.length, 0);
  });
});
