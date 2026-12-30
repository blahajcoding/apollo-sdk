import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ApolloClient } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prepareVoiceAudio } from "../src/audio.js";
import { registerApolloReadTools, registerApolloTools } from "../src/tools.js";

type Result = { isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };
type Tool = { cb: (args: Record<string, unknown>) => Promise<Result> };
const hasFfmpeg =
  spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

function collect(client: ApolloClient, readOnly = false): Map<string, Tool> {
  const tools = new Map<string, Tool>();
  const server = {
    tool(name: string, _d: string, _s: unknown, _a: unknown, cb: Tool["cb"]) {
      tools.set(name, { cb });
    },
  } as unknown as McpServer;
  if (readOnly) registerApolloReadTools(server, client);
  else registerApolloTools(server, client);
  return tools;
}

describe("apollo-mcp voice messages", () => {
  it("receives, converts, and sends voice messages", { skip: !hasFfmpeg }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "apollo-voice-test-"));
    try {
      const wav = path.join(dir, "tone.wav");
      const generated = spawnSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
        "-ar", "44100", "-ac", "2", wav,
      ]);
      assert.equal(generated.status, 0);
      const sent: Array<Record<string, unknown>> = [];
      let stored = Buffer.alloc(0);
      const client = new ApolloClient({
        token: "tok",
        fetch: async (input, init) => {
          const p = new URL(String(input)).pathname;
          if (p === "/rooms/room") {
            sent.push(JSON.parse(String(init?.body)));
            stored = Buffer.from(String(sent[sent.length - 1]!.voice), "base64");
            return new Response(JSON.stringify({ ok: true, seq: 30 }));
          }
          if (p === "/messages/30/voice") return new Response(new Uint8Array(stored), { headers: { "content-type": "audio/mp4" } });
          if (p === "/state") return new Response(JSON.stringify({ rooms: [{ id: "room", messages: [{ seq: 30, voiceDuration: 1.02 }] }] }));
          throw new Error("Unexpected path " + p);
        },
      });
      const tools = collect(client);
      const ro = collect(client, true);
      assert.equal(ro.has("apollo_get_voice_message"), true);
      assert.equal(ro.has("apollo_send_voice_message"), false);

      const first = await tools.get("apollo_send_voice_message")!.cb({ roomId: "room", filePath: wav, clientID: "c1" });
      assert.equal(first.isError, undefined, first.content[0]?.text);
      assert.equal(JSON.parse(first.content[0]!.text!).converted, true);
      const out = path.join(dir, "out.m4a");
      await fs.writeFile(out, stored);
      const probe = spawnSync("ffprobe", [
        "-v", "error", "-show_entries", "stream=codec_name,profile,sample_rate,channels", "-of", "json", out,
      ]);
      assert.deepEqual(JSON.parse(String(probe.stdout)).streams, [
        { codec_name: "aac", profile: "LC", sample_rate: "24000", channels: 1 },
      ]);

      const original = stored.toString("base64");
      const second = await tools.get("apollo_send_voice_message")!.cb({ roomId: "room", audioBase64: original });
      assert.equal(JSON.parse(second.content[0]!.text!).converted, false);
      assert.equal(stored.toString("base64"), original);

      const both = await tools.get("apollo_send_voice_message")!.cb({ roomId: "room", audioBase64: original, filePath: wav });
      assert.equal(both.isError, true);
      assert.equal(sent.length, 2);

      const got = await ro.get("apollo_get_voice_message")!.cb({ messageSeq: 30 });
      assert.equal(got.isError, undefined);
      assert.equal(JSON.parse(got.content[0]!.text!).voiceDuration, 1.02);
      assert.deepEqual(got.content[1], { type: "audio", data: original, mimeType: "audio/mp4" });

      const previous = process.env.APOLLO_FFMPEG;
      process.env.APOLLO_FFMPEG = path.join(dir, "missing-ffmpeg");
      try {
        assert.equal((await prepareVoiceAudio(stored)).converted, false);
        await assert.rejects(prepareVoiceAudio(await fs.readFile(wav)), /Install ffmpeg/);
      } finally {
        if (previous === undefined) delete process.env.APOLLO_FFMPEG;
        else process.env.APOLLO_FFMPEG = previous;
      }

      const long = path.join(dir, "long.wav");
      assert.equal(spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "62", long]).status, 0);
      await assert.rejects(prepareVoiceAudio(await fs.readFile(long)), /maximum is 60/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("returns audio even if optional transcription is unavailable", async () => {
    const previous = process.env.APOLLO_WHISPER_DIR;
    process.env.APOLLO_WHISPER_DIR = path.join(os.tmpdir(), "apollo-no-whisper-" + process.pid);
    try {
      const client = new ApolloClient({
        token: "tok",
        fetch: async (input) => {
          const p = new URL(String(input)).pathname;
          if (p.endsWith("/voice")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } });
          return new Response(JSON.stringify({ rooms: [{ id: "room", messages: [{ seq: 5, voiceDuration: 2 }] }] }));
        },
      });
      const result = await collect(client, true).get("apollo_get_voice_message")!.cb({ messageSeq: 5, transcribe: true });
      const meta = JSON.parse(result.content[0]!.text!);
      assert.equal(meta.voiceDuration, 2);
      assert.match(meta.transcriptionError, /not installed/);
      assert.equal(result.content[1]!.type, "audio");
    } finally {
      if (previous === undefined) delete process.env.APOLLO_WHISPER_DIR;
      else process.env.APOLLO_WHISPER_DIR = previous;
    }
  });
});
