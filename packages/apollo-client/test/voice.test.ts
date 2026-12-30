import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, MAX_VOICE_BYTES, readMp4Duration } from "../src/index.js";

function box(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length + 8);
  header.write(type, 4, "ascii");
  return Buffer.concat([header, data]);
}

function m4a(seconds = 3): Buffer {
  const mvhd = Buffer.alloc(20);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 16);
  return Buffer.concat([
    box("ftyp", Buffer.concat([Buffer.from("M4A "), Buffer.alloc(4)])),
    box("moov", box("mvhd", mvhd)),
    box("mdat", Buffer.from([1, 2, 3])),
  ]);
}

describe("ApolloClient voice messages", () => {
  it("downloads audio and sends bytes or base64", async () => {
    const audio = m4a();
    const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        calls.push({
          method: init?.method ?? "GET",
          path,
          ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
        });
        assert.equal(new Headers(init?.headers).get("User-Agent"), "curl/8.4.0");
        if (path.endsWith("/voice")) return new Response(new Uint8Array(audio), { headers: { "content-type": "audio/mp4" } });
        return new Response(JSON.stringify({ ok: true, seq: 20 }));
      },
    });
    const received = await client.getVoiceMessage(20);
    assert.equal(received.contentType, "audio/mp4");
    assert.deepEqual(Buffer.from(received.data), audio);
    assert.equal(readMp4Duration(audio), 3);

    assert.deepEqual(await client.sendVoiceMessage("ROOM", audio, { clientID: "c1" }), { ok: true, seq: 20 });
    assert.deepEqual(calls[1], {
      method: "POST",
      path: "/rooms/room",
      body: { autoRead: false, voice: audio.toString("base64"), text: "", clientID: "c1", requestReceipts: true },
    });
    await client.sendVoiceMessage("room", audio.toString("base64"));
    assert.match(String(calls[2]!.body!.clientID), /^[0-9a-f-]{36}$/);
    assert.equal(calls[2]!.body!.voice, audio.toString("base64"));
  });

  it("rejects invalid, oversized, and overly long audio before sending", async () => {
    let calls = 0;
    const client = new ApolloClient({
      token: "tok",
      fetch: async () => {
        calls++;
        return new Response("{}");
      },
    });
    await assert.rejects(client.sendVoiceMessage("room", new Uint8Array([1, 2, 3])), /MP4 or M4A/);
    await assert.rejects(client.sendVoiceMessage("room", Buffer.from("RIFF0000WAVEfmt ")), /MP4 or M4A/);
    await assert.rejects(client.sendVoiceMessage("room", "not base64!"), /base64/);
    const large = Buffer.alloc(MAX_VOICE_BYTES + 1);
    m4a().copy(large);
    await assert.rejects(client.sendVoiceMessage("room", large), /size limit/);
    await assert.rejects(client.sendVoiceMessage("room", large.toString("base64")), /size limit/);
    await assert.rejects(client.sendVoiceMessage("room", m4a(61)), /maximum is 60/);
    await assert.rejects(client.getVoiceMessage("../1"));
    assert.equal(calls, 0);
  });

  it("reports missing messages and finds durations in state or history", async () => {
    const client = new ApolloClient({
      token: "tok",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/voice")) return new Response(JSON.stringify({ error: "Message unavailable." }), { status: 404 });
        if (path === "/state") {
          return new Response(JSON.stringify({ rooms: [{ id: "room", messages: [{ seq: 20, text: "", voiceDuration: 6.57 }] }] }));
        }
        if (path === "/rooms/room/history") {
          assert.deepEqual(JSON.parse(String(init?.body)), { before: 11 });
          return new Response(JSON.stringify({ messages: [{ seq: 10, text: "", voiceDuration: 2.5 }] }));
        }
        throw new Error("Unexpected path " + path);
      },
    });
    await assert.rejects(client.getVoiceMessage(99), (err: unknown) => err instanceof ApolloApiError && err.status === 404);
    assert.equal(await client.getVoiceMessageDuration(20), 6.57);
    assert.equal(await client.getVoiceMessageDuration(10, "room"), 2.5);
  });
});
