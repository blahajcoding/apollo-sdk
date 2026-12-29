import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, type FetchLike } from "../src/index.js";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x80, 0xfe, 0xff, 0xd9]);
const mp4 = new Uint8Array(Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from("ftypmp42"), Buffer.from([0xff, 0x00, 0x80, 0x00])]));

function setup(override?: () => Response) {
  const calls: Array<{ path: string; method: string; headers: Record<string, string> }> = [];
  const fetch: FetchLike = async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string> });
    if (path === "/state") {
      return new Response(JSON.stringify({
        stories: [
          { id: "photo", image: 1, video: 0 },
          { id: "video", image: 1, video: 1 },
        ],
      }));
    }
    if (override) return override();
    if (path === "/stories/photo" || path === "/stories/video" || path === "/stories/a%2Fb") {
      return new Response(jpeg, { headers: { "Content-Type": "image/jpeg" } });
    }
    if (path === "/stories/video/video") {
      return new Response(mp4, { headers: { "Content-Type": "video/mp4" } });
    }
    return new Response(JSON.stringify({ error: "Story not found." }), { status: 404 });
  };
  return { client: new ApolloClient({ token: "tok", fetch }), calls };
}

describe("ApolloClient story media (offline mocked fetch)", () => {
  it("getStoryMedia returns exact binary photo and video data", async () => {
    const { client, calls } = setup();
    assert.deepEqual(await client.getStoryMedia("photo"), {
      data: jpeg, contentType: "image/jpeg", extension: "jpg",
    });
    assert.deepEqual(await client.getStoryMedia("video"), {
      data: mp4, contentType: "video/mp4", extension: "mp4",
    });
    assert.deepEqual(await client.getStoryMedia("video", { thumbnailOnly: true }), {
      data: jpeg, contentType: "image/jpeg", extension: "jpg",
    });
    await client.getStoryMedia("a/b");
    const mediaCalls = calls.filter((call) => call.path !== "/state");
    assert.deepEqual(mediaCalls.map((call) => call.path), [
      "/stories/photo", "/stories/video/video", "/stories/video", "/stories/a%2Fb",
    ]);
    for (const call of mediaCalls) {
      assert.equal(call.method, "GET");
      assert.equal(call.headers.Authorization, "Bearer tok");
      assert.equal(call.headers["User-Agent"], "curl/8.4.0");
    }
  });

  it("getStoryMedia detects generic binary types and reports errors", async () => {
    const generic = setup(() => new Response(mp4, { headers: { "Content-Type": "application/octet-stream" } }));
    assert.equal((await generic.client.getStoryMedia("video")).contentType, "video/mp4");
    const params = setup(() => new Response(jpeg, { headers: { "Content-Type": "image/jpeg; charset=binary" } }));
    assert.equal((await params.client.getStoryMedia("photo")).contentType, "image/jpeg");

    const { client, calls } = setup();
    await assert.rejects(
      () => client.getStoryMedia("missing"),
      (err: unknown) => err instanceof ApolloApiError && err.status === 404 && err.apiMessage === "Story not found.",
    );
    const before = calls.length;
    for (const id of ["", " ", ".", ".."]) {
      await assert.rejects(() => client.getStoryMedia(id), /non-empty storyId/);
    }
    assert.equal(calls.length, before);

    await assert.rejects(
      () => setup(() => new Response(new Uint8Array(), { headers: { "Content-Type": "image/jpeg" } })).client.getStoryMedia("photo"),
      /empty story media/,
    );
    await assert.rejects(
      () => setup(() => new Response("{}", { headers: { "Content-Type": "application/json" } })).client.getStoryMedia("photo"),
      /did not return story media/,
    );
    await assert.rejects(async () => new ApolloClient().transport.requestBinary("/stories/photo"), /session bearer token/);
  });
});
