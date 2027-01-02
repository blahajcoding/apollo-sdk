import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type EndSessionsTarget } from "../src/index.js";

describe("ApolloClient ending sessions (offline mocked fetch)", () => {
  it("sends exactly one target to POST /sessions/end", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        calls.push({ method: init?.method ?? "GET", path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({}));
      },
    });
    const targets: EndSessionsTarget[] = [{ id: "Session-ABC" }, { others: true }, { all: true }];
    for (const target of targets) {
      assert.deepEqual(await client.endSessions(target), {});
    }
    assert.deepEqual(calls, targets.map((body) => ({ method: "POST", path: "/sessions/end", body })));
  });

  it("rejects missing, mixed, or invalid targets without sending", async () => {
    let calls = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return new Response(JSON.stringify({}));
      },
    });
    const invalid: unknown[] = [
      undefined, null, "id", [], {}, { id: "" }, { id: "  " }, { id: 3 },
      { others: false }, { all: false }, { others: "true" }, { all: 1 },
      { id: "s", others: true }, { id: "s", all: true }, { others: true, all: true },
      { other: true }, { id: undefined }, { others: true, extra: true },
    ];
    for (const target of invalid) {
      await assert.rejects(client.endSessions(target as EndSessionsTarget));
    }
    assert.equal(calls, 0);
  });

  it("surfaces API errors without retrying and rejects non-object success payloads", async () => {
    let calls = 0;
    let status = 404;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return status === 404
          ? new Response(JSON.stringify({ error: "Session unavailable." }), { status })
          : new Response(JSON.stringify([]));
      },
    });
    await assert.rejects(client.endSessions({ id: "s" }), /Session unavailable/);
    assert.equal(calls, 1);
    status = 200;
    await assert.rejects(client.endSessions({ others: true }), /invalid payload/);
    assert.equal(calls, 2);
  });
});
