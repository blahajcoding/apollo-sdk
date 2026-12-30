import { lookupAppleMusicSong, parseAppleMusicSongLink } from "../src/index.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ApolloApiError,
  ApolloClient,
  DEFAULT_APOLLO_BASE_URL,
  personId,
  type AppState,
  type FetchLike,
  type Story,
} from "../src/index.js";

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function createMockFetch(
  handler: (req: RecordedRequest) => { status?: number; headers?: Record<string, string>; body?: unknown },
): { fetch: FetchLike; calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = [];
  const mockFetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const headers: Record<string, string> = {};
    if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
      for (const [k, v] of Object.entries(init.headers)) {
        if (typeof v === "string") headers[k] = v;
      }
    }
    const body = typeof init?.body === "string" ? init.body : undefined;
    const recorded: RecordedRequest = { url, method, headers, body };
    calls.push(recorded);

    const res = handler(recorded);
    const status = res.status ?? 200;
    const responseHeaders = new Headers(res.headers ?? {});
    const rawBody =
      status === 304 || res.body === undefined
        ? null
        : typeof res.body === "string"
          ? res.body
          : JSON.stringify(res.body);
    return new Response(rawBody, { status, headers: responseHeaders });
  };
  return { fetch: mockFetch, calls };
}

const sampleState: AppState = {
  friends: [{ id: "u-2", name: "Alex", username: "alex" }],
  incoming: [],
  outgoing: [],
  blocked: [],
  stories: [
    {
      id: "st-1",
      author: "u-2",
      text: "coffee run",
      public: false,
      created: "2026-12-28T10:00:00Z",
      viewed: false,
      viewCount: 3,
    },
  ],
  rooms: [
    {
      id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      members: ["u-1", "u-2"],
      unread: 1,
      canSend: true,
      hasEarlier: true,
      messages: [
        {
          seq: 42,
          sender: "u-2",
          text: "hey!",
          created: "2026-12-28T11:00:00Z",
        },
      ],
    },
  ],
  notifications: [
    {
      id: "n-1",
      kind: "message",
      actor: "u-2",
      name: "Alex",
      created: "2026-12-28T11:00:00Z",
      seen: false,
      roomID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    },
  ],
  unseenNotifications: 1,
  events: [
    {
      id: "ev-1",
      title: "Late night ramen",
      location: "Soho",
      date: "2026-12-30T20:00:00Z",
      going: true,
      host: "u-2",
    },
  ],
};

describe("ApolloClient (offline mocked fetch)", () => {
  it("getMe sends GET /me with Bearer token and parses UserProfile", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: { id: "u-1", name: "Venus", username: "st3llarorb" },
    }));
    const client = new ApolloClient({ token: "tok-123", fetch });
    const me = await client.getMe();

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/me`);
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.equal(me.username, "st3llarorb");
  });

  it("pollState sends If-None-Match and lowercased X-Huddle-Room, handles 200 and 304", async () => {
    let hit = 0;
    const { fetch, calls } = createMockFetch(() => {
      hit += 1;
      if (hit === 1) {
        return { status: 200, headers: { ETag: '"v1"' }, body: sampleState };
      }
      return { status: 304, headers: { ETag: '"v1"' } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const first = await client.pollState({ roomId: "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" });
    assert.equal(first.kind, "updated");
    if (first.kind === "updated") {
      assert.equal(first.etag, '"v1"');
      assert.equal(first.state.rooms.length, 1);
    }
    assert.equal(calls[0]?.headers["X-Huddle-Room"], "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    assert.equal(calls[0]?.headers["If-None-Match"], undefined);

    const second = await client.pollState();
    assert.equal(second.kind, "not_modified");
    assert.equal(calls[1]?.headers["If-None-Match"], '"v1"');
  });

  it("listRooms, listStories, and listEvents use GET /state and reuse cached snapshot on 304", async () => {
    let hit = 0;
    const { fetch, calls } = createMockFetch(() => {
      hit += 1;
      return hit === 1
        ? { status: 200, headers: { ETag: '"e1"' }, body: sampleState }
        : { status: 304, headers: { ETag: '"e1"' } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const rooms = await client.listRooms();
    const stories = await client.listStories();
    const events = await client.listEvents();

    assert.equal(rooms.length, 1);
    assert.equal(stories.length, 1);
    assert.equal(events.length, 1);
    assert.equal(calls.length, 3);
    assert.equal(calls[1]?.headers["If-None-Match"], '"e1"');
  });

  it("getRoomHistory sends POST /rooms/{lowercased-id}/history with { before }", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: {
        messages: [{ seq: 41, sender: "u-1", text: "earlier", created: "2026-12-28T10:55:00Z" }],
        hasEarlier: false,
        revision: 5,
      },
    }));

    const client = new ApolloClient({ token: "tok-123", fetch });
    const history = await client.getRoomHistory("AAAA-BBBB", { before: 42 });

    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/rooms/aaaa-bbbb/history`);
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { before: 42 });
    assert.equal(history.messages[0]?.seq, 41);
    assert.equal(history.hasEarlier, false);
  });

  it("getStoryViewers sends GET /stories/{id}/viewers", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: {
        viewers: [
          {
            person: { id: "u-2", name: "Alex", username: "alex" },
            viewedAt: "2026-12-28T10:15:00Z",
          },
        ],
      },
    }));

    const client = new ApolloClient({ token: "tok-123", fetch });
    const res = await client.getStoryViewers("st-1");

    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/stories/st-1/viewers`);
    assert.equal(res.viewers[0]?.person.username, "alex");
  });

  it("getProfile sends GET /profiles/{id}", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: {
        profile: { id: "u-2", name: "Alex", username: "alex" },
        bio: "hello",
        friendCount: 12,
        canMessage: true,
      },
    }));

    const client = new ApolloClient({ token: "tok-123", fetch });
    const prof = await client.getProfile("u-2");

    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/profiles/u-2`);
    assert.equal(prof.bio, "hello");
    assert.equal(prof.friendCount, 12);
  });

  it("findUser sends POST /find and discoverUsers sends POST /discover", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      if (req.url.endsWith("/find")) {
        return { body: { profile: { id: "u-3", name: "Sam", username: "sam" } } };
      }
      return { body: { people: [{ person: { id: "u-4", name: "Kai", username: "kai" }, mutualCount: 2 }], next: "c2" } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const found = await client.findUser("sam");
    const discovered = await client.discoverUsers({ query: "kai", cursor: "c1" });

    assert.equal(calls[0]?.method, "POST");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { username: "sam" });
    assert.equal(found.id, "u-3");

    assert.equal(calls[1]?.method, "POST");
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { query: "kai", cursor: "c1" });
    assert.equal(discovered.next, "c2");
  });

  it("listNotifications sends POST /notifications/history", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: {
        items: sampleState.notifications,
        more: true,
        cursor: { before: "2026-12-28T11:00:00Z", skip: 1 },
      },
    }));

    const client = new ApolloClient({ token: "tok-123", fetch });
    const res = await client.listNotifications({ newFirst: true, skip: 0 });

    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/notifications/history`);
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { newFirst: true, skip: 0 });
    assert.equal(res.items.length, 1);
    assert.equal(res.more, true);
  });

  it("sends a live notifications cursor back unchanged", async () => {
    const cursor = { before: 1766000000, skip: ["n-1", "n-2"] };
    const { fetch, calls } = createMockFetch(() => ({ body: { items: [], more: true, cursor } }));
    const client = new ApolloClient({ token: "tok-123", fetch });

    const first = await client.listNotifications();
    await client.listNotifications({ before: first.cursor?.before, skip: first.cursor?.skip });

    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), cursor);
  });

  it("types the live story shape and reads an author's id either way", async () => {
    const story: Story = {
      id: "st-2",
      author: { id: "u-9", name: "Kai", username: "kai", verified: true },
      public: 1,
      created: 1766000000,
      viewed: 0,
      video: 0,
      embed: { id: "st-1", author: { id: "u-2", name: "Alex", username: "alex" }, image: 1, video: 0, text: "hi" },
    };
    assert.equal(personId(story.author), "u-9");
    assert.equal(personId("u-2"), "u-2");
  });

  it("throws ApolloApiError with parsed { error } message on HTTP failure", async () => {
    const { fetch } = createMockFetch(() => ({
      status: 401,
      body: { error: "Unauthorized" },
    }));

    const client = new ApolloClient({ token: "expired", fetch });
    await assert.rejects(
      () => client.getMe(),
      (err: unknown) => {
        assert.ok(err instanceof ApolloApiError);
        assert.equal(err.status, 401);
        assert.equal(err.apiMessage, "Unauthorized");
        return true;
      },
    );
  });
});


describe("ApolloClient Phase 2 mutating methods (offline mocked fetch)", () => {
  it("sets a default User-Agent header on every request to avoid Cloudflare 1010", async () => {
    const { fetch, calls } = createMockFetch(() => ({
      body: { id: "u-1", name: "nib", username: "nib" },
    }));
    const client = new ApolloClient({ token: "tok-123", fetch });
    await client.getMe();
    assert.ok(calls[0]?.headers["User-Agent"]?.startsWith("curl/"));
  });

  it("createRoom sends POST /rooms { members } and sendMessage sends POST /rooms/{lowercased-id}", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      if (req.url.endsWith("/rooms")) return { body: { id: "ROOM-UUID-1" } };
      return { body: { seq: 101, created: 1798513600 } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const room = await client.createRoom(["u-juni"]);
    assert.equal(room.id, "ROOM-UUID-1");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { members: ["u-juni"] });

    const sent = await client.sendMessage("ROOM-UUID-1", { text: "hello!", clientID: "cid-1" });
    assert.equal(sent.seq, 101);
    assert.equal(calls[1]?.method, "POST");
    assert.equal(calls[1]?.url, `${DEFAULT_APOLLO_BASE_URL}/rooms/room-uuid-1`);
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
      clientID: "cid-1",
      autoRead: true,
      requestReceipts: true,
      text: "hello!",
    });
  });

  it("reactMessage and unsendMessage hit POST /messages/{seq}/reaction and /unsend", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      if (req.url.endsWith("/reaction")) return { body: { reactions: [{ emoji: "👍", count: 1, mine: true }] } };
      return { body: { ok: true } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const rx = await client.reactMessage(101, "👍");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/messages/101/reaction`);
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { reaction: "👍" });
    assert.equal(rx.reactions?.[0]?.emoji, "👍");

    await client.unsendMessage(101);
    assert.equal(calls[1]?.method, "POST");
    assert.equal(calls[1]?.url, `${DEFAULT_APOLLO_BASE_URL}/messages/101/unsend`);
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {});
  });

  it("createStory sends POST /stories and deleteStory sends POST /stories/{id} { action: delete }", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      if (req.url.endsWith("/stories")) return { body: { id: "st-new", mentions: [], isPublic: false } };
      return { body: { ok: true } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const st = await client.createStory({ photo: "AAAA", text: "hi", isPublic: false, clientID: "cid-st" });
    assert.equal(st.id, "st-new");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, `${DEFAULT_APOLLO_BASE_URL}/stories`);
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
      public: false,
      clientID: "cid-st",
      photo: "AAAA",
      text: "hi",
    });

    const del = await client.deleteStory("st-new");
    assert.equal(del.ok, true);
    assert.equal(calls[1]?.method, "POST");
    assert.equal(calls[1]?.url, `${DEFAULT_APOLLO_BASE_URL}/stories/st-new`);
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { action: "delete" });
  });

  it("createStory sends an empty text for a photo without words, because the server requires the field", async () => {
    const { fetch, calls } = createMockFetch(() => ({ body: { id: "st-photo", mentions: [], isPublic: false } }));
    const client = new ApolloClient({ token: "tok-123", fetch });

    await client.createStory({ photo: "AAAA", clientID: "cid-photo" });
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
      public: false,
      clientID: "cid-photo",
      photo: "AAAA",
      text: "",
    });
  });

  it("addFriend, acceptFriend, declineFriend, cancelFriend send POST /links with request/accept/remove", async () => {
    const { fetch, calls } = createMockFetch(() => ({ body: { ok: true } }));
    const client = new ApolloClient({ token: "tok-123", fetch });

    await client.addFriend("u-juni");
    await client.acceptFriend("u-juni");
    await client.declineFriend("u-juni");
    await client.cancelFriend("u-juni");

    assert.deepEqual(
      calls.map((c) => JSON.parse(c.body ?? "{}")),
      [
        { user: "u-juni", action: "request" },
        { user: "u-juni", action: "accept" },
        { user: "u-juni", action: "remove" },
        { user: "u-juni", action: "remove" },
      ],
    );
  });

  it("setProfile merges omitted fields from GET /me and sends PUT /me with avatar", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      if (req.method === "GET") {
        return { body: { profile: { id: "u-nib", name: "nib", username: "nib", birthday: "2000-01-01" } } };
      }
      return { body: { profile: { id: "u-nib", name: "nib2", username: "nib", birthday: "2000-01-01", revision: "rev-2" } } };
    });

    const client = new ApolloClient({ token: "tok-123", fetch });
    const updated = await client.setProfile({ name: "nib2", avatar: "BASE64JPEG" });
    assert.equal(updated.name, "nib2");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[1]?.method, "PUT");
    assert.equal(calls[1]?.url, `${DEFAULT_APOLLO_BASE_URL}/me`);
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
      name: "nib2",
      username: "nib",
      birthday: "2000-01-01",
      avatar: "BASE64JPEG",
    });
  });
});

describe("ApolloClient Phase 3 event methods (offline mocked fetch)", () => {
  it("createEvent sends POST /events with integer epoch date and default friends visibility", async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (url, init) => {
        calls.push({
          url: String(url),
          method: init?.method ?? "GET",
          body: JSON.parse(String(init?.body ?? "{}")),
        });
        return new Response(JSON.stringify({ ok: true, id: "ev-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const res1 = await client.createEvent({
      title: "Coffee hang",
      location: "Soho",
      date: "2026-12-30T19:00:00Z",
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.id, "ev-123");
    assert.equal(calls[0]!.method, "POST");
    assert.ok(calls[0]!.url.endsWith("/events"));
    assert.deepEqual(calls[0]!.body, {
      title: "Coffee hang",
      location: "Soho",
      date: Math.floor(Date.parse("2026-12-30T19:00:00Z") / 1000),
      visibility: "friends",
    });

    await client.createEvent({
      title: "Private dinner",
      location: "Home",
      date: 1798600679,
      visibility: "private",
      latitude: 51.5074,
      longitude: -0.1278,
      photo: "base64jpg",
      invitees: ["u-1"],
      clientID: "cid-1",
    });
    assert.deepEqual(calls[1]!.body, {
      title: "Private dinner",
      location: "Home",
      date: 1798600679,
      visibility: "private",
      latitude: 51.5074,
      longitude: -0.1278,
      photo: "base64jpg",
      invitees: ["u-1"],
      clientID: "cid-1",
    });
  });

  it("rsvpEvent and cancelEvent send POST /events with going and action=cancel", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const rsvp = await client.rsvpEvent({ eventId: "ev-123", going: true, revision: 2 });
    assert.equal(rsvp.ok, true);
    assert.deepEqual(bodies[0], { event: "ev-123", going: true, revision: 2 });

    const unrsvp = await client.rsvpEvent({ eventId: "ev-123", going: false });
    assert.equal(unrsvp.ok, true);
    assert.deepEqual(bodies[1], { event: "ev-123", going: false });

    const cancel = await client.cancelEvent({ eventId: "ev-123", revision: 3 });
    assert.equal(cancel.ok, true);
    assert.deepEqual(bodies[2], { event: "ev-123", action: "cancel", revision: 3 });
  });
});

describe("ApolloClient Phase 4 story polls & Apple Music song links (offline mocked fetch)", () => {
  it("parseAppleMusicSongLink normalizes Apple Music / iTunes URLs and canonical strings", () => {
    assert.equal(
      parseAppleMusicSongLink("https://music.apple.com/us/song/cruel-summer/1468058171").songLink,
      "apple:us:1468058171",
    );
    assert.equal(
      parseAppleMusicSongLink("https://music.apple.com/gb/album/lover/1468058165?i=1468058171").songLink,
      "apple:gb:1468058171",
    );
    assert.equal(
      parseAppleMusicSongLink("https://itunes.apple.com/jp/album/foo/id12345?i=987654321").songLink,
      "apple:jp:987654321",
    );
    assert.equal(
      parseAppleMusicSongLink("apple:de:5551234").appleMusicUrl,
      "https://music.apple.com/de/song/5551234",
    );
    assert.throws(
      () => parseAppleMusicSongLink("https://music.apple.com/us/album/lover/1468058165"),
      /missing a track parameter/,
    );
    assert.throws(
      () => parseAppleMusicSongLink("https://open.spotify.com/track/123"),
      /Unsupported song link host/,
    );
  });

  it("lookupAppleMusicSong queries itunes.apple.com/lookup with curl/8.4.0 UA", async () => {
    let seenUrl = "";
    let seenUa = "";
    const resolved = await lookupAppleMusicSong(
      "https://music.apple.com/us/album/cruel-summer/1468058165?i=1468058171",
      {
        fetch: async (url, init) => {
          seenUrl = String(url);
          const hdrs = new Headers(init?.headers);
          seenUa = hdrs.get("user-agent") ?? "";
          return new Response(
            JSON.stringify({
              resultCount: 1,
              results: [{ wrapperType: "track", kind: "song", trackId: 1468058171, trackName: "Cruel Summer", artistName: "Taylor Swift" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        },
      },
    );
    assert.equal(seenUrl, "https://itunes.apple.com/lookup?id=1468058171&country=us&entity=song");
    assert.equal(seenUa, "curl/8.4.0");
    assert.equal(resolved.songLink, "apple:us:1468058171");
    assert.equal(resolved.trackName, "Cruel Summer");
    assert.equal(resolved.artistName, "Taylor Swift");
  });

  it("createStory attaches poll with default placement and normalizes Apple Music songLink", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "story-p4" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    await client.createStory({
      text: "poll story",
      poll: { question: "Tea or coffee?", options: ["Tea", "Coffee"] },
    });
    assert.deepEqual(bodies[0]!.poll, {
      question: "Tea or coffee?",
      options: ["Tea", "Coffee"],
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      aspect: 0.75,
    });

    await client.createStory({
      text: "song story",
      songLink: "https://music.apple.com/gb/song/cruel-summer/1468058171",
    });
    assert.equal(bodies[1]!.songLink, "apple:gb:1468058171");

    await assert.rejects(
      () => client.createStory({ text: "bad poll", poll: { question: "Q", options: ["OnlyOne"] } }),
      /between 2 and 4/,
    );
    await assert.rejects(
      () => client.createStory({ text: "both", songLink: "apple:us:123", musicId: "clip-1" }),
      /cannot specify both songLink and musicId/,
    );
  });
});

describe("ApolloClient bio (offline mocked fetch)", () => {
  it("setBio sends POST /me/bio, returns parsed mentions, and clears with an empty string", async () => {
    const { fetch, calls } = createMockFetch((req) => {
      const body = JSON.parse(req.body ?? "{}") as { bio?: unknown };
      if (typeof body.bio !== "string") return { status: 400, body: { error: "Check bio." } };
      return {
        body: {
          ok: true,
          bioMentions: body.bio.includes("@alex") ? [{ id: "u-2", username: "alex" }] : [],
        },
      };
    });
    const client = new ApolloClient({ token: "tok-123", fetch });

    const updated = await client.setBio("Making music with @alex");
    assert.deepEqual(updated, { ok: true, bioMentions: [{ id: "u-2", username: "alex" }] });
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, DEFAULT_APOLLO_BASE_URL + "/me/bio");
    assert.equal(calls[0]?.headers.Authorization, "Bearer tok-123");
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), { bio: "Making music with @alex" });

    const cleared = await client.setBio("");
    assert.deepEqual(cleared, { ok: true, bioMentions: [] });
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.method, "POST");
    assert.equal(calls[1]?.url, DEFAULT_APOLLO_BASE_URL + "/me/bio");
    assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { bio: "" });
  });
});
