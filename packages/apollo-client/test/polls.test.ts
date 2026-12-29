import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, DEFAULT_APOLLO_BASE_URL, type FetchLike } from "../src/index.js";

describe("ApolloClient story polls (offline mocked fetch)", () => {
  it("votePoll posts the zero-based choice and returns poll results", async () => {
    const calls: Array<{ url: string; method?: string; headers: Record<string, string>; body: unknown }> = [];
    const result = { closed: false, choice: 0, counts: [1, 0] };
    const fetch: FetchLike = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify(result));
    };
    const client = new ApolloClient({ token: "tok", fetch });
    assert.deepEqual(await client.votePoll("story/1", 0), result);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/stories/story%2F1/poll");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok");
    assert.deepEqual(calls[0]?.body, { choice: 0 });

    for (const choice of [-1, 0.5, NaN, Infinity]) {
      await assert.rejects(() => client.votePoll("story-1", choice), /non-negative integer/);
    }
    for (const id of ["", " ", ".", ".."]) {
      await assert.rejects(() => client.votePoll(id, 0), /non-empty storyId/);
    }
    assert.equal(calls.length, 1);
  });

  it("votePoll surfaces API errors and rejects malformed responses", async () => {
    const denied = new ApolloClient({
      token: "tok",
      fetch: async () => new Response(JSON.stringify({ error: "You can’t vote in your own poll." }), { status: 403 }),
    });
    await assert.rejects(
      () => denied.votePoll("story-1", 0),
      (err: unknown) => err instanceof ApolloApiError && err.status === 403 && /own poll/.test(err.message),
    );
    const malformed = new ApolloClient({
      token: "tok",
      fetch: async () => new Response(JSON.stringify({ closed: false })),
    });
    await assert.rejects(() => malformed.votePoll("story-1", 0), /invalid payload/);
  });

  it("getPollResults reads poll results without voting and listStories preserves state polls", async () => {
    const stored = { id: "story-1", author: "u-1", public: false, created: 1, viewed: false,
      poll: { question: "tea or coffee?", options: ["tea", "coffee"] } };
    const methods: string[] = [];
    let pollBody: unknown = { closed: false, counts: [2, 1] };
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        methods.push((init?.method ?? "GET") + " " + new URL(String(input)).pathname);
        return new Response(JSON.stringify(String(input).endsWith("/state") ? { stories: [stored] } : pollBody));
      },
    });
    assert.deepEqual(await client.getPollResults("story-1"), { closed: false, counts: [2, 1] });
    pollBody = { closed: false };
    assert.deepEqual(await client.getPollResults("story-1"), { closed: false });
    pollBody = { closed: false, counts: ["bad"] };
    await assert.rejects(() => client.getPollResults("story-1"), /invalid payload/);
    await assert.rejects(() => client.getPollResults(""), /non-empty storyId/);
    assert.deepEqual(await client.listStories(), [stored]);
    assert.deepEqual(methods, [
      "GET /stories/story-1/poll",
      "GET /stories/story-1/poll",
      "GET /stories/story-1/poll",
      "GET /state",
    ]);
  });
});
