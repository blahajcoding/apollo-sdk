import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ApolloClient, isFinalizedH264Mp4, isJpeg } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ type: string; text?: string; resource?: { blob?: string; mimeType?: string } }> };
type Tool = { cb: (args: Record<string, unknown>) => Promise<Result> };
const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

function collect(client: ApolloClient, readOnly = false): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = {
    tool(name: string, _d: string, _s: unknown, _a?: unknown, cb?: Tool["cb"]) {
      tools.set(name, { cb: (cb ?? (_a as Tool["cb"])) });
    },
  } as unknown as McpServer;
  if (readOnly) registerApolloReadTools(server, client);
  else registerApolloTools(server, client);
  return tools;
}

describe("apollo-mcp video messages", () => {
  it("converts, sends, and downloads a chat video", { skip: !hasFfmpeg }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "apollo-video-mcp-"));
    try {
      const source = path.join(dir, "clip.webm");
      const generated = spawnSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc=size=320x240:rate=24:duration=2",
        "-c:v", "libvpx", source,
      ]);
      assert.equal(generated.status, 0, String(generated.stderr));
      let stored = Buffer.alloc(0);
      let sent: Record<string, unknown> | undefined;
      const client = new ApolloClient({
        token: "tok",
        fetch: async (input, init) => {
          const p = new URL(String(input)).pathname;
          if (p === "/rooms/room/video") {
            sent = JSON.parse(String(init?.body));
            stored = Buffer.from(String(sent!.video), "base64");
            return new Response(JSON.stringify({ ok: true, seq: 41 }));
          }
          if (p === "/messages/41/video") return new Response(new Uint8Array(stored), { headers: { "content-type": "video/mp4" } });
          throw new Error("Unexpected path " + p);
        },
      });
      const tools = collect(client);
      const ro = collect(client, true);
      assert.equal(ro.has("apollo_get_video_message"), true);
      assert.equal(ro.has("apollo_send_video_message"), false);

      const sentResult = await tools.get("apollo_send_video_message")!.cb({ roomId: "room", filePath: source, clientID: "c1", text: "[test] video from nib" });
      assert.equal(sentResult.isError, undefined, sentResult.content[0]?.text);
      const payload = JSON.parse(sentResult.content[0]!.text!);
      assert.equal(payload.seq, 41);
      assert.equal(payload.converted, true);
      assert.equal(isFinalizedH264Mp4(stored), true);
      assert.equal(isJpeg(Buffer.from(String(sent!.photo), "base64")), true);
      assert.equal(sent!.text, "[test] video from nib");

      const downloaded = await tools.get("apollo_get_video_message")!.cb({ messageSeq: 41 });
      assert.equal(downloaded.isError, undefined, downloaded.content[0]?.text);
      assert.equal(downloaded.content[1]?.resource?.blob, stored.toString("base64"));

      const viewOnce = await tools.get("apollo_send_video_message")!.cb({ roomId: "room", filePath: source, viewOnce: true });
      assert.equal(viewOnce.isError, true);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
