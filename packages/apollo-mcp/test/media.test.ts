import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PHASE1_READ_ONLY_TOOL_NAMES, registerApolloReadTools } from "../src/tools.js";

describe("apollo-mcp story media (offline mocked fetch)", () => {
  it("apollo_get_story_media returns inline images and embedded video resources in read-only mode", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x80, 0xff, 0xd9]);
    const mp4 = Buffer.from([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const paths: string[] = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        paths.push(path);
        if (path === "/state") {
          return new Response(JSON.stringify({ stories: [{ id: "p", image: 1, video: 0 }, { id: "v", image: 1, video: 1 }] }));
        }
        if (path === "/stories/v/video") return new Response(mp4, { headers: { "Content-Type": "video/mp4" } });
        if (path === "/stories/p" || path === "/stories/v") return new Response(jpeg, { headers: { "Content-Type": "image/jpeg" } });
        return new Response("missing", { status: 404 });
      },
    });
    type Result = { isError?: boolean; content: Array<Record<string, any>> };
    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<Result>>();
    const annotations = new Map<string, Record<string, unknown>>();
    const server = {
      tool(name: string, _d: string, _s: unknown, ann: Record<string, unknown>, cb: (args: Record<string, unknown>) => Promise<Result>) {
        handlers.set(name, cb);
        annotations.set(name, ann);
      },
    } as unknown as McpServer;
    registerApolloReadTools(server, client);
    assert.ok((PHASE1_READ_ONLY_TOOL_NAMES as readonly string[]).includes("apollo_get_story_media"));
    assert.equal(annotations.get("apollo_get_story_media")?.readOnlyHint, true);
    const getMedia = handlers.get("apollo_get_story_media")!;

    const photo = await getMedia({ storyId: "p" });
    assert.deepEqual(JSON.parse(photo.content[0]!.text), { storyId: "p", contentType: "image/jpeg", extension: "jpg", size: jpeg.length });
    assert.deepEqual(photo.content[1], { type: "image", data: jpeg.toString("base64"), mimeType: "image/jpeg" });

    const video = await getMedia({ storyId: "v" });
    assert.deepEqual(JSON.parse(video.content[0]!.text), { storyId: "v", contentType: "video/mp4", extension: "mp4", size: mp4.length });
    assert.deepEqual(video.content[1], {
      type: "resource",
      resource: { uri: "apollo://stories/v.mp4", mimeType: "video/mp4", blob: mp4.toString("base64") },
    });

    const thumb = await getMedia({ storyId: "v", thumbnailOnly: true });
    assert.equal(thumb.content[1]!.type, "image");
    assert.equal(thumb.content[1]!.data, jpeg.toString("base64"));

    const missing = await getMedia({ storyId: "missing" });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0]!.text, /404/);
  });
});
