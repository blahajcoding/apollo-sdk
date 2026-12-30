import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ApolloClient, isFinalizedH264Mp4 } from "../src/index.js";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
const encoderList = hasFfmpeg ? String(spawnSync("ffmpeg", ["-hide_banner", "-encoders"]).stdout) : "";
const h264 = /\blibx264\b/.test(encoderList) ? "libx264" : /\blibopenh264\b/.test(encoderList) ? "libopenh264" : "";
function hevcEncoder(): string { return /\blibx265\b/.test(encoderList) ? "libx265" : ""; }

function fixtures(): { video: Buffer; preview: Buffer; hevc: Buffer } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apollo-video-client-"));
  const video = path.join(dir, "clip.mp4");
  const preview = path.join(dir, "preview.jpg");
  const hevc = path.join(dir, "hevc.mp4");
  assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=12:duration=1", "-c:v", h264, "-pix_fmt", "yuv420p", "-movflags", "+faststart", video]).status, 0);
  assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, "-frames:v", "1", preview]).status, 0);
  if (hevcEncoder()) {
    assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, "-c:v", hevcEncoder(), "-tag:v", "hvc1", "-pix_fmt", "yuv420p", hevc]).status, 0);
  }
  const out = { video: fs.readFileSync(video), preview: fs.readFileSync(preview), hevc: fs.existsSync(hevc) ? fs.readFileSync(hevc) : Buffer.alloc(0) };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

describe("ApolloClient video messages", () => {
  it("sends a chat video with its JPEG preview and downloads it", { skip: !hasFfmpeg || !h264 }, async () => {
    const { video, preview } = fixtures();
    assert.equal(isFinalizedH264Mp4(video), true);
    const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const p = new URL(String(input)).pathname;
        calls.push({ method: init?.method ?? "GET", path: p, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
        if (p.endsWith("/video") && (init?.method ?? "GET") === "GET") {
          return new Response(new Uint8Array(video), { headers: { "content-type": "video/mp4" } });
        }
        return new Response(JSON.stringify({ ok: true, seq: 40 }));
      },
    });
    assert.deepEqual(await client.sendVideoMessage("ROOM", video, { preview, clientID: "c1", text: "[test] video from nib" }), { ok: true, seq: 40 });
    assert.deepEqual(calls[0], {
      method: "POST",
      path: "/rooms/room/video",
      body: {
        video: video.toString("base64"),
        photo: preview.toString("base64"),
        text: "[test] video from nib",
        clientID: "c1",
        autoRead: false,
        requestReceipts: true,
      },
    });
    const downloaded = await client.getVideoMessage(40);
    assert.equal(downloaded.contentType, "video/mp4");
    assert.deepEqual(Buffer.from(downloaded.data), video);
  });

  it("rejects HEVC, missing previews, and view-once before sending", { skip: !hasFfmpeg || !h264 }, async () => {
    const { video, preview, hevc } = fixtures();
    let calls = 0;
    const client = new ApolloClient({ token: "tok", fetch: async () => { calls++; return new Response("{}"); } });
    if (hevc.length) await assert.rejects(client.sendVideoMessage("room", hevc, { preview }), /finalized H.264/);
    await assert.rejects(client.sendVideoMessage("room", video, { preview: Buffer.from("nope") }), /JPEG/);
    await assert.rejects(client.sendVideoMessage("room", video, { preview, viewOnce: true }), /View-once/);
    await assert.rejects(client.getVideoMessage("../1"));
    assert.equal(calls, 0);
  });

  it("publishes a video story with photo as the preview", { skip: !hasFfmpeg || !h264 }, async () => {
    const { video, preview } = fixtures();
    let body: Record<string, unknown> | undefined;
    const client = new ApolloClient({
      token: "tok",
      fetch: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: "story" }));
      },
    });
    await client.createStory({ video, photo: preview.toString("base64"), text: "", isPublic: false, clientID: "s1" });
    assert.equal(body?.video, video.toString("base64"));
    assert.equal(body?.photo, preview.toString("base64"));
    assert.equal(body?.public, false);
    await assert.rejects(client.createStory({ video, text: "" }), /JPEG preview/);
  });
});
