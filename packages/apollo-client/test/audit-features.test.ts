import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, searchGifs, NOTO_EMOJI_GIFS } from "../src/index.js";

const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const TINY_JPEG_B64 = TINY_JPEG.toString("base64");

function mockJsonFetch(log: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }>) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : null;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    log.push({ url, method, body, headers });

    if (url.endsWith("/photo") || url.endsWith("/open")) {
      return new Response(TINY_JPEG, {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    if (url.endsWith("/phone")) {
      return new Response(JSON.stringify({ available: false, verified: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

describe("ApolloClient audit-ported features (offline mocked fetch)", () => {
  it("editEvent sends action: 'edit' with revision, visibility, and optional fields", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });

    const res = await client.editEvent({
      eventId: "11111111-2222-4333-8444-555555555555",
      revision: 3,
      title: "Rooftop Hang",
      location: "London",
      date: 1800000000,
      visibility: "private",
      removePhoto: true,
      invitees: ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"],
      clientID: "cid-edit",
    });

    assert.equal(res.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.method, "POST");
    assert.ok(calls[0]!.url.endsWith("/events"));
    assert.deepEqual(calls[0]!.body, {
      action: "edit",
      event: "11111111-2222-4333-8444-555555555555",
      revision: 3,
      title: "Rooftop Hang",
      location: "London",
      date: 1800000000,
      visibility: "private",
      removePhoto: true,
      invitees: ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"],
      clientID: "cid-edit",
    });

    await assert.rejects(() =>
      client.editEvent({
        eventId: "11111111-2222-4333-8444-555555555555",
        revision: -1,
        title: "Bad",
        location: "X",
        date: 1800000000,
        visibility: "public",
      }),
    );
  });

  it("notifications: setNotificationRead, markNotificationOpened, clearNotifications", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });

    await client.setNotificationRead(42, true);
    await client.markNotificationOpened(42);
    await client.clearNotifications(100);

    assert.equal(calls.length, 3);
    assert.ok(calls[0]!.url.endsWith("/notifications/status"));
    assert.deepEqual(calls[0]!.body, { id: 42, read: true });
    assert.ok(calls[1]!.url.endsWith("/notifications/opened"));
    assert.deepEqual(calls[1]!.body, { id: 42 });
    assert.ok(calls[2]!.url.endsWith("/notifications/clear"));
    assert.deepEqual(calls[2]!.body, { through: 100 });

    await assert.rejects(() => client.setNotificationRead(0, true));
    await assert.rejects(() => client.clearNotifications(0));
  });

  it("stories: pinStory, setStoryAudience, voteStory", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });
    const sid = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";

    await client.pinStory(sid, true);
    await client.setStoryAudience(sid, false);
    await client.voteStory(sid, 1);
    await client.voteStory(sid, 0);
    await client.voteStory(sid, -1);

    assert.equal(calls.length, 5);
    assert.ok(calls[0]!.url.endsWith(`/stories/${sid.toLowerCase()}`));
    assert.deepEqual(calls[0]!.body, { action: "pin", pinned: true });
    assert.deepEqual(calls[1]!.body, { action: "audience", public: false });
    assert.deepEqual(calls[2]!.body, { vote: 1 });
    assert.deepEqual(calls[3]!.body, { vote: 0 });
    assert.deepEqual(calls[4]!.body, { vote: -1 });
  });

  it("reports: message, story, profile, event", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });

    await client.reportMessage(55, "Spam");
    await client.reportStory("11111111-1111-4111-8111-111111111111", "Harassment");
    await client.reportProfile("22222222-2222-4222-8222-222222222222", "Inappropriate content");
    await client.reportEvent("33333333-3333-4333-8333-333333333333", "Other");

    assert.equal(calls.length, 4);
    assert.ok(calls[0]!.url.endsWith("/messages/55/report"));
    assert.deepEqual(calls[0]!.body, { reason: "Spam" });
    assert.ok(calls[1]!.url.endsWith("/stories/11111111-1111-4111-8111-111111111111"));
    assert.deepEqual(calls[1]!.body, { reason: "Harassment" });
    assert.ok(calls[2]!.url.endsWith("/profiles/22222222-2222-4222-8222-222222222222/report"));
    assert.deepEqual(calls[2]!.body, { reason: "Inappropriate content" });
    assert.ok(calls[3]!.url.endsWith("/events/33333333-3333-4333-8333-333333333333/report"));
    assert.deepEqual(calls[3]!.body, { reason: "Other" });
  });

  it("chat photos, view-once snap & open, replyTo, and delivery/read receipts", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });
    const room = "8f292cf6-05da-4d13-9ec4-931b2472253d";

    await client.sendMessage(room, { snap: TINY_JPEG_B64, replyTo: 123, clientID: "cid-snap" });
    await assert.rejects(() => client.sendMessage(room, { photo: TINY_JPEG_B64, snap: TINY_JPEG_B64 }));
    await assert.rejects(() => client.sendMessage(room, { snap: Buffer.from("not-jpeg").toString("base64") }));

    const photo = await client.getMessagePhoto(123);
    assert.equal(photo.contentType, "image/jpeg");
    assert.equal(photo.data.byteLength, TINY_JPEG.byteLength);

    const opened = await client.openViewOncePhoto(124);
    assert.equal(opened.contentType, "image/jpeg");

    await client.sendDeliveryReceipts([123, 124]);
    await client.sendReadReceipts(room, [124]);

    assert.equal(calls.length, 5);
    assert.deepEqual(calls[0]!.body, {
      clientID: "cid-snap",
      autoRead: true,
      requestReceipts: true,
      snap: TINY_JPEG_B64,
      replyTo: 123,
    });
    assert.equal(calls[1]!.method, "GET");
    assert.ok(calls[1]!.url.endsWith("/messages/123/photo"));
    assert.equal(calls[2]!.method, "POST");
    assert.ok(calls[2]!.url.endsWith("/messages/124/open"));
    assert.equal(calls[2]!.headers["Cache-Control"], "no-store");
    assert.ok(calls[3]!.url.endsWith("/chat/delivery"));
    assert.deepEqual(calls[3]!.body, { messages: [123, 124] });
    assert.ok(calls[4]!.url.endsWith(`/rooms/${room}/viewed`));
    assert.deepEqual(calls[4]!.body, { messages: [124] });
  });

  it("friends, blasts, music, phone, and account methods", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
    const client = new ApolloClient({ token: "tok", fetch: mockJsonFetch(calls) });

    await client.removeFriend("10a2d62d-2210-45a1-a5ac-4314804b2428");
    await client.sendBlast({ id: "blast-1", text: "Hello", recipientIDs: ["10a2d62d-2210-45a1-a5ac-4314804b2428"] });
    await client.browseMusic();
    await client.getMusicPreview("clip-1");
    await client.fetchMusicClip("clip-1");
    const phone = await client.getPhoneStatus();
    assert.equal(phone.available, false);
    await client.startPhoneVerification("+447700900123");
    await client.checkPhoneVerification("+447700900123", "123456");
    await client.matchPhoneHashes(["abc123"]);
    await client.removePhoneNumber();
    await client.logout();
    await client.deleteAccount();

    assert.equal(calls.length, 12);
    assert.deepEqual(calls[0]!.body, { user: "10a2d62d-2210-45a1-a5ac-4314804b2428", action: "remove" });
    assert.deepEqual(calls[1]!.body, { id: "blast-1", text: "Hello", recipientIDs: ["10a2d62d-2210-45a1-a5ac-4314804b2428"] });
    assert.deepEqual(calls[2]!.body, { action: "browse" });
    assert.deepEqual(calls[3]!.body, { action: "play", clipId: "clip-1" });
    assert.deepEqual(calls[4]!.body, { action: "fetch", clipId: "clip-1" });
    assert.equal(calls[5]!.method, "GET");
    assert.ok(calls[5]!.url.endsWith("/phone"));
    assert.ok(calls[6]!.url.endsWith("/phone/start"));
    assert.ok(calls[7]!.url.endsWith("/phone/check"));
    assert.ok(calls[8]!.url.endsWith("/phone/match"));
    assert.ok(calls[9]!.url.endsWith("/phone/remove"));
    assert.ok(calls[10]!.url.endsWith("/logout"));
    assert.equal(calls[11]!.method, "DELETE");
    assert.ok(calls[11]!.url.endsWith("/me"));
  });

  it("searchGifs returns Noto emoji GIFs offline and calls Giphy only when apiKey is given", async () => {
    const noto = await searchGifs("fire", { source: "noto" });
    assert.ok(noto.length >= 1);
    assert.equal(noto[0]!.id, "noto:1f525");
    assert.ok(NOTO_EMOJI_GIFS.length >= 10);

    let giphyCalled = false;
    const giphy = await searchGifs("cats", {
      source: "giphy",
      apiKey: "test-key",
      fetch: (async (url: string | URL | Request) => {
        giphyCalled = true;
        assert.ok(String(url).includes("api.giphy.com/v1/gifs/search"));
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "abc123",
                title: "Happy Cat",
                images: {
                  original: { url: "https://media.giphy.com/media/abc123/giphy.gif" },
                  fixed_width_small: { url: "https://media.giphy.com/media/abc123/100w.gif" },
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch,
    });
    assert.equal(giphyCalled, true);
    assert.equal(giphy.length, 1);
    assert.equal(giphy[0]!.id, "abc123");
    assert.equal(giphy[0]!.source, "giphy");
  });
});
