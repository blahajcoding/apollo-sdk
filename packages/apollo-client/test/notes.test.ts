import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, DEFAULT_APOLLO_BASE_URL, type FetchLike, type Note } from "../src/index.js";

const own: Note = { id: "note-1", owner: "u-1", text: "listening to music", expires: 1798662089, score: 0, vote: 0 };
const friend: Note = { id: "note-2", owner: "u-2", text: "coffee?", expires: 1798662100, score: 2, vote: 0 };

function setup(handler: (url: string, init: RequestInit | undefined) => Response) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const fetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return handler(url, init);
  };
  return { client: new ApolloClient({ token: "tok-123", fetch }), calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("ApolloClient notes (offline mocked fetch)", () => {
  it("listNotes returns own and friends' notes from GET /state and reuses the ETag cache", async () => {
    let count = 0;
    const { client, calls } = setup(() => {
      count += 1;
      if (count === 2) return new Response(null, { status: 304 });
      return json({ notes: [own, friend] }, 200, { ETag: '"notes-v1"' });
    });
    assert.deepEqual(await client.listNotes(), [own, friend]);
    assert.deepEqual(await client.listNotes(), [own, friend]);
    assert.deepEqual(await client.listNotes({ forceRefresh: true }), [own, friend]);
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/state");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.equal(calls[1]?.headers["If-None-Match"], '"notes-v1"');
    assert.equal(calls[2]?.headers["If-None-Match"], undefined);

    assert.deepEqual(await setup(() => json({})).client.listNotes(), []);
    await assert.rejects(() => setup(() => json({ notes: {} })).client.listNotes(), /invalid notes payload/);
  });

  it("setNote posts only text and returns the created note", async () => {
    const { client, calls } = setup((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { text: string };
      return json({ note: { ...own, text: body.text } });
    });
    assert.deepEqual(await client.setNote("listening to music"), own);
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/me/note");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.deepEqual(calls[0]?.body, { text: "listening to music" });

    const max = "a".repeat(60);
    assert.equal((await client.setNote(max)).text, max);
    assert.equal(calls.length, 2);
  });

  it("setNote rejects empty and overlong notes before sending a request", async () => {
    const { client, calls } = setup(() => json({ note: own }));
    for (const text of ["", "   ", "a".repeat(61)]) {
      await assert.rejects(() => client.setNote(text), /non-empty note of up to 60 characters/);
    }
    assert.equal(calls.length, 0);
    await assert.rejects(
      () => setup(() => json({})).client.setNote("hello"),
      /invalid payload/,
    );
  });

  it("setNote reports an existing-note conflict without retrying and preserves other errors", async () => {
    for (const status of [409, 200]) {
      const { client, calls } = setup(() => json({ error: "Your note changed. Reopen it to try again." }, status));
      await assert.rejects(
        () => client.setNote("another note"),
        (err: unknown) =>
          err instanceof ApolloApiError &&
          err.status === status &&
          /A note already exists and cannot be changed.*Delete the existing note first.*until it expires/.test(err.message),
      );
      assert.equal(calls.length, 1);
    }
    const { client } = setup(() => json({ error: "Check your note." }, 400));
    await assert.rejects(
      () => client.setNote("hello"),
      (err: unknown) => err instanceof ApolloApiError && err.apiMessage === "Check your note.",
    );
  });

  it("voteNote posts the vote to the encoded note path and validates input", async () => {
    const { client, calls } = setup((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { vote: number };
      return json({ score: body.vote, vote: body.vote });
    });
    assert.deepEqual(await client.voteNote("note/2", 1), { score: 1, vote: 1 });
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/notes/note%2F2/vote");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.deepEqual(calls[0]?.body, { vote: 1 });

    // -1 and 0 are inferred values; this only checks the outgoing request.
    for (const vote of [-1, 0]) {
      assert.deepEqual(await client.voteNote("note-2", vote), { score: vote, vote });
      assert.deepEqual(calls[calls.length - 1]?.body, { vote });
    }
    for (const vote of [2, 0.5, NaN]) {
      await assert.rejects(() => client.voteNote("note-2", vote), /vote to be 1/);
    }
    for (const id of ["", " ", ".", ".."]) {
      await assert.rejects(() => client.voteNote(id, 1), /non-empty noteId/);
    }
    assert.equal(calls.length, 3);

    const unavailable = setup(() => json({ error: "That note is no longer available" }, 404));
    await assert.rejects(() => unavailable.client.voteNote("note-1", 1), /That note is no longer available/);
    await assert.rejects(() => setup(() => json({})).client.voteNote("note-2", 1), /invalid payload/);
  });
});

describe("ApolloClient deleteNote (offline mocked fetch)", () => {
  it("deleteNote posts the note ID under remove and returns the ok result", async () => {
    const { client, calls } = setup(() => json({ ok: true }));
    assert.deepEqual(await client.deleteNote("note-1"), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/me/note");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.deepEqual(calls[0]?.body, { remove: "note-1" });

    for (const id of ["", "   "]) {
      await assert.rejects(() => client.deleteNote(id), /non-empty noteId/);
    }
    assert.equal(calls.length, 1);

    await assert.rejects(
      () => setup(() => json({ error: "Check your note." }, 400)).client.deleteNote("note-1"),
      (err: unknown) => err instanceof ApolloApiError && err.status === 400 && err.apiMessage === "Check your note.",
    );
    await assert.rejects(() => setup(() => json({ ok: false })).client.deleteNote("note-1"), /invalid payload/);
    await assert.rejects(() => setup(() => json({})).client.deleteNote("note-1"), /invalid payload/);
  });
});
