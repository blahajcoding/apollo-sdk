import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloClient, type FetchLike } from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createApolloHttpServer } from "../src/http-server.js";
import { PHASE1_READ_ONLY_TOOL_NAMES, PHASE3_EVENT_TOOL_NAMES, registerApolloReadTools } from "../src/tools.js";

describe("apollo-mcp Phase 1 read-only server", () => {
  it("registers exactly the 14 read-only tools and zero mutating tools", () => {
    const registered: string[] = [];
    const fakeServer = {
      tool(name: string) {
        registered.push(name);
      },
    } as unknown as McpServer;

    const client = new ApolloClient({ token: "test-token" });
    registerApolloReadTools(fakeServer, client);

    assert.deepEqual(registered, [...PHASE1_READ_ONLY_TOOL_NAMES]);
    assert.equal(registered.length, 14);
    const forbiddenTools: readonly string[] = ["apollo_set_privacy", "apollo_set_chat_preferences", "apollo_set_blasts_muted", "apollo_set_note", "apollo_delete_note", "apollo_vote_note", "apollo_vote_poll", "apollo_send_message", "apollo_react_message", "apollo_unsend_message"];
    for (const forbidden of forbiddenTools) {
      assert.ok(!new Set<string>(registered).has(forbidden));
    }
  });

  it("executes tool handlers against a mocked ApolloClient without network access", async () => {
    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>>();

    const fakeServer = {
      tool(name: string, _desc: string, _schema: unknown, _ann: unknown, cb: (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>) {
        handlers.set(name, cb);
      },
    } as unknown as McpServer;

    const mockFetch: FetchLike = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/me")) {
        return new Response(JSON.stringify({ id: "u-1", name: "Venus", username: "st3llarorb" }), { status: 200 });
      }
      if (url.endsWith("/state")) {
        return new Response(
          JSON.stringify({
            friends: [],
            incoming: [],
            outgoing: [],
            blocked: [],
            stories: [{ id: "st-1", author: "u-2", public: false, created: "2026-12-28", viewed: false }],
            rooms: [{ id: "room-1", members: ["u-1", "u-2"], unread: 0, messages: [], canSend: true }],
            notifications: [],
            unseenNotifications: 0,
            events: [{ id: "ev-1", title: "Coffee", date: "2026-12-30" }],
          }),
          { status: 200, headers: { ETag: '"t1"' } },
        );
      }
      if (url.endsWith("/rooms/room-1/history")) {
        return new Response(JSON.stringify({ messages: [{ seq: 10, sender: "u-2", text: "hi", created: "2026-12-28" }], hasEarlier: false }), { status: 200 });
      }
      if (url.endsWith("/stories/st-1/viewers")) {
        return new Response(JSON.stringify({ viewers: [] }), { status: 200 });
      }
      if (url.endsWith("/profiles/u-2")) {
        return new Response(JSON.stringify({ profile: { id: "u-2", name: "Alex", username: "alex" }, bio: "hi" }), { status: 200 });
      }
      if (url.endsWith("/find")) {
        return new Response(JSON.stringify({ profile: { id: "u-2", name: "Alex", username: "alex" } }), { status: 200 });
      }
      if (url.endsWith("/notifications/history")) {
        return new Response(JSON.stringify({ items: [], more: false }), { status: 200 });
      }
      throw new Error(`Unexpected mocked URL: ${url}`);
    };

    const client = new ApolloClient({ token: "test-token", fetch: mockFetch });
    registerApolloReadTools(fakeServer, client);

    const meRes = await handlers.get("apollo_get_me")!({});
    assert.equal(JSON.parse(meRes.content[0]!.text).username, "st3llarorb");

    const chatsRes = await handlers.get("apollo_list_chats")!({});
    assert.equal(JSON.parse(chatsRes.content[0]!.text).count, 1);

    const histRes = await handlers.get("apollo_read_chat")!({ roomId: "ROOM-1", before: 11 });
    assert.equal(JSON.parse(histRes.content[0]!.text).source, "history");

    const storiesRes = await handlers.get("apollo_list_stories")!({});
    assert.equal(JSON.parse(storiesRes.content[0]!.text).count, 1);

    const viewersRes = await handlers.get("apollo_get_story_viewers")!({ storyId: "st-1" });
    assert.deepEqual(JSON.parse(viewersRes.content[0]!.text).viewers, []);

    const eventsRes = await handlers.get("apollo_list_events")!({});
    assert.equal(JSON.parse(eventsRes.content[0]!.text).count, 1);

    const profRes = await handlers.get("apollo_get_profile")!({ userId: "u-2" });
    assert.equal(JSON.parse(profRes.content[0]!.text).bio, "hi");

    const findRes = await handlers.get("apollo_find_user")!({ username: "alex" });
    assert.equal(JSON.parse(findRes.content[0]!.text).user.id, "u-2");

    const notifRes = await handlers.get("apollo_list_notifications")!({ newFirst: true });
    assert.equal(JSON.parse(notifRes.content[0]!.text).more, false);
  });
});

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ALL_TOOL_NAMES, PHASE2_MUTATING_TOOL_NAMES, registerApolloTools } from "../src/tools.js";

describe("apollo-mcp Phase 2 full server (read + mutating)", () => {
  it("registers all 40 tools (14 read-only + 23 Phase 2 + 3 Phase 3 event tools)", () => {
    const registered: string[] = [];
    const fakeServer = {
      tool(name: string) {
        registered.push(name);
      },
    } as unknown as McpServer;

    const client = new ApolloClient({ token: "test-token" });
    registerApolloTools(fakeServer, client);

    assert.deepEqual(registered, [...ALL_TOOL_NAMES]);
    assert.equal(PHASE2_MUTATING_TOOL_NAMES.length, 23);
    assert.equal(registered.length, 40);
  });

  it("executes all 10 Phase 2 mutating tool handlers against mocked fetch", async () => {
    const handlers = new Map<
      string,
      (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>
    >();

    const fakeServer = {
      tool(
        name: string,
        _desc: string,
        _schema: unknown,
        _ann: unknown,
        cb: (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>,
      ) {
        handlers.set(name, cb);
      },
    } as unknown as McpServer;

    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      seen.push({ method, url, body });

      if (url.endsWith("/find")) {
        return new Response(JSON.stringify({ profile: { id: "u-juni", name: "Juniper", username: "juni" } }), { status: 200 });
      }
      if (url.endsWith("/rooms")) {
        return new Response(JSON.stringify({ id: "room-juni" }), { status: 200 });
      }
      if (url.endsWith("/rooms/room-juni")) {
        return new Response(JSON.stringify({ seq: 55 }), { status: 200 });
      }
      if (url.endsWith("/messages/55/reaction")) {
        return new Response(JSON.stringify({ reactions: [{ emoji: "🔥", count: 1, mine: true }] }), { status: 200 });
      }
      if (url.endsWith("/messages/55/unsend")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/stories")) {
        return new Response(JSON.stringify({ id: "story-1", mentions: [], isPublic: false }), { status: 200 });
      }
      if (url.endsWith("/stories/story-1")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/links")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/me") && method === "GET") {
        return new Response(JSON.stringify({ profile: { id: "u-nib", name: "nib", username: "nib", birthday: "2000-01-01" } }), { status: 200 });
      }
      if (url.endsWith("/me") && method === "PUT") {
        return new Response(JSON.stringify({ profile: { id: "u-nib", name: "nib", username: "nib", birthday: "2000-01-01", revision: "rev-3" } }), { status: 200 });
      }
      throw new Error(`Unexpected mocked URL: ${method} ${url}`);
    };

    const client = new ApolloClient({ token: "test-token", fetch: mockFetch });
    registerApolloTools(fakeServer, client);

    // Create a temp fake image for photoPath / avatarPath tests
    const tmpImg = path.join(os.tmpdir(), `apollo-test-${Date.now()}.jpg`);
    await fs.writeFile(tmpImg, Buffer.from("fake-jpeg-bytes"));

    try {
      const sendRes = await handlers.get("apollo_send_message")!({ username: "@juni", text: "hi juni" });
      assert.equal(JSON.parse(sendRes.content[0]!.text).seq, 55);

      const reactRes = await handlers.get("apollo_react_message")!({ messageSeq: 55, reaction: "🔥" });
      assert.equal(JSON.parse(reactRes.content[0]!.text).reaction, "🔥");

      const unsendRes = await handlers.get("apollo_unsend_message")!({ messageSeq: 55 });
      assert.equal(JSON.parse(unsendRes.content[0]!.text).ok, true);

      const createStoryRes = await handlers.get("apollo_create_story")!({ photoPath: tmpImg, text: "caption", isPublic: false });
      assert.equal(JSON.parse(createStoryRes.content[0]!.text).id, "story-1");

      const delStoryRes = await handlers.get("apollo_delete_story")!({ storyId: "story-1" });
      assert.equal(JSON.parse(delStoryRes.content[0]!.text).ok, true);

      const addRes = await handlers.get("apollo_add_friend")!({ username: "juni" });
      assert.equal(JSON.parse(addRes.content[0]!.text).action, "request");

      const accRes = await handlers.get("apollo_accept_friend")!({ userId: "u-juni" });
      assert.equal(JSON.parse(accRes.content[0]!.text).action, "accept");

      const decRes = await handlers.get("apollo_decline_friend")!({ userId: "u-juni" });
      assert.equal(JSON.parse(decRes.content[0]!.text).action, "remove");

      const canRes = await handlers.get("apollo_cancel_friend")!({ userId: "u-juni" });
      assert.equal(JSON.parse(canRes.content[0]!.text).action, "remove");

      const profRes = await handlers.get("apollo_set_profile")!({ avatarPath: tmpImg });
      assert.equal(JSON.parse(profRes.content[0]!.text).revision, "rev-3");
      const putMe = seen.find((s) => s.method === "PUT" && s.url.endsWith("/me"));
      assert.equal((putMe?.body as Record<string, unknown>).avatar, Buffer.from("fake-jpeg-bytes").toString("base64"));
    } finally {
      await fs.unlink(tmpImg).catch(() => {});
    }
  });
});

describe("apollo-mcp Phase 3 event tools (offline mocked fetch)", () => {
  it("executes apollo_create_event, apollo_rsvp_event, and apollo_cancel_event", async () => {
    const seen: Array<{ method: string; url: string; body?: unknown }> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (url, init) => {
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        seen.push({ method: init?.method ?? "GET", url: String(url), body });
        if (body && typeof body === "object" && "title" in body) {
          return new Response(JSON.stringify({ ok: true, id: "ev-99" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>>();
    const server = new McpServer({ name: "test", version: "0.3.0" });
    const origTool = server.tool.bind(server);
    (server as unknown as { tool: (...args: unknown[]) => unknown }).tool = (...args: unknown[]) => {
      const name = String(args[0]);
      const cb = args[args.length - 1] as (a: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>;
      handlers.set(name, cb);
      return origTool(...(args as Parameters<typeof origTool>));
    };
    registerApolloTools(server, client);

    for (const name of PHASE3_EVENT_TOOL_NAMES) {
      assert.ok(handlers.has(name), `missing handler ${name}`);
    }

    const tmpImg = path.join(os.tmpdir(), `apollo-ev-test-${Date.now()}.jpg`);
    await fs.writeFile(tmpImg, Buffer.from("fake-cover-jpg"));
    try {
      const createRes = await handlers.get("apollo_create_event")!({
        title: "Board games",
        location: "Cafe",
        date: "2026-12-31T20:00:00Z",
        visibility: "private",
        photoPath: tmpImg,
      });
      assert.equal(JSON.parse(createRes.content[0]!.text).id, "ev-99");
      assert.equal((seen[0]!.body as Record<string, unknown>).photo, Buffer.from("fake-cover-jpg").toString("base64"));

      const rsvpRes = await handlers.get("apollo_rsvp_event")!({ eventId: "ev-99", going: true, revision: 0 });
      assert.equal(JSON.parse(rsvpRes.content[0]!.text).ok, true);
      assert.deepEqual(seen[1]!.body, { event: "ev-99", going: true, revision: 0 });

      const cancelRes = await handlers.get("apollo_cancel_event")!({ eventId: "ev-99", revision: 0 });
      assert.equal(JSON.parse(cancelRes.content[0]!.text).ok, true);
      assert.deepEqual(seen[2]!.body, { event: "ev-99", action: "cancel", revision: 0 });
    } finally {
      await fs.unlink(tmpImg).catch(() => {});
    }
  });
});

describe("apollo-mcp Streamable HTTP transport (offline mocked ApolloClient)", () => {
  it("enforces optional bearer auth, handles initialize/tools/list/tools/call, and cleans up sessions on DELETE", async () => {
    const client = new ApolloClient({
      token: "apollo-tok",
      fetch: async (url) => {
        if (String(url).endsWith("/me")) {
          return new Response(
            JSON.stringify({ profile: { id: "u-nib", name: "nib", username: "nib" } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ error: "Not found." }), { status: 404 });
      },
    });

    const handle = createApolloHttpServer({
      createMcpServer: () => {
        const s = new McpServer({ name: "apollo-social", version: "0.3.0" });
        registerApolloReadTools(s, client);
        return s;
      },
      path: "/mcp",
      authToken: "secret-tailnet-token",
    });

    await new Promise<void>((resolve) => handle.server.listen(0, "127.0.0.1", () => resolve()));
    const addr = handle.server.address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const health = await fetch(`${base}/health`);
      assert.equal(health.status, 200);
      assert.equal((await health.json() as { ok: boolean }).ok, true);

      const notFound = await fetch(`${base}/nope`);
      assert.equal(notFound.status, 404);

      const unauth1 = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
      assert.equal(unauth1.status, 401);
      const unauth2 = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
        body: "{}",
      });
      assert.equal(unauth2.status, 401);

      const authHeaders = {
        Authorization: "Bearer secret-tailnet-token",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };

      const methodNotAllowed = await fetch(`${base}/mcp`, {
        method: "PUT",
        headers: { Authorization: "Bearer secret-tailnet-token" },
      });
      assert.equal(methodNotAllowed.status, 405);

      const badInit = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      assert.equal(badInit.status, 400);

      const initRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test-client", version: "1.0.0" },
          },
        }),
      });
      assert.equal(initRes.status, 200);
      const sessionId = initRes.headers.get("mcp-session-id");
      assert.ok(sessionId && sessionId.length > 0, "expected mcp-session-id header");
      assert.equal(handle.getSessionCount(), 1);
      await initRes.text();

      const notifRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { ...authHeaders, "mcp-session-id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      });
      assert.ok(notifRes.status === 200 || notifRes.status === 202);
      await notifRes.text();

      const parseRpc = async (res: Response): Promise<Record<string, unknown>> => {
        const text = await res.text();
        const ct = res.headers.get("content-type") ?? "";
        if (ct.includes("text/event-stream")) {
          const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
          assert.ok(dataLine, `expected SSE data line in: ${text}`);
          return JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
        }
        return JSON.parse(text) as Record<string, unknown>;
      };

      const listRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { ...authHeaders, "mcp-session-id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      });
      assert.equal(listRes.status, 200);
      const listJson = await parseRpc(listRes);
      const toolsArr = (listJson.result as { tools: Array<{ name: string }> }).tools;
      assert.equal(toolsArr.length, 14);

      const callRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { ...authHeaders, "mcp-session-id": sessionId },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "apollo_get_me", arguments: {} },
        }),
      });
      assert.equal(callRes.status, 200);
      const callJson = await parseRpc(callRes);
      const contentText = (callJson.result as { content: Array<{ text: string }> }).content[0]!.text;
      assert.equal((JSON.parse(contentText) as { username: string }).username, "nib");

      const delRes = await fetch(`${base}/mcp`, {
        method: "DELETE",
        headers: { Authorization: "Bearer secret-tailnet-token", "mcp-session-id": sessionId },
      });
      assert.ok(delRes.status === 200 || delRes.status === 204);
      assert.equal(handle.getSessionCount(), 0);

      const afterDel = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { ...authHeaders, "mcp-session-id": sessionId },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
      });
      assert.equal(afterDel.status, 404);
    } finally {
      await handle.close();
    }
  });
});

describe("apollo-mcp Phase 4 story poll & Apple Music songLink tool (offline mocked fetch)", () => {
  it("apollo_create_story forwards poll placement defaults and normalized songLink", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const client = new ApolloClient({
      token: "tok",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "story-mcp-p4", mentions: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>>();
    const server = new McpServer({ name: "test", version: "0.3.0" });
    const origTool = server.tool.bind(server);
    (server as unknown as { tool: (...args: unknown[]) => unknown }).tool = (...args: unknown[]) => {
      const name = String(args[0]);
      const cb = args[args.length - 1] as (a: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>;
      handlers.set(name, cb);
      return origTool(...(args as Parameters<typeof origTool>));
    };
    registerApolloTools(server, client);

    const pollRes = await handlers.get("apollo_create_story")!({
      text: "Vote!",
      poll: { question: "Cats or dogs?", options: ["Cats", "Dogs"], y: 0.4 },
    });
    assert.equal(JSON.parse(pollRes.content[0]!.text).id, "story-mcp-p4");
    assert.deepEqual(bodies[0]!.poll, {
      question: "Cats or dogs?",
      options: ["Cats", "Dogs"],
      x: 0.5,
      y: 0.4,
      scale: 1,
      rotation: 0,
      aspect: 0.75,
    });

    const songRes = await handlers.get("apollo_create_story")!({
      text: "Now playing",
      songLink: "https://music.apple.com/us/album/lover/1468058165?i=1468058171",
    });
    assert.equal(JSON.parse(songRes.content[0]!.text).id, "story-mcp-p4");
    assert.equal(bodies[1]!.songLink, "apple:us:1468058171");
  });
});

describe("apollo-mcp bio", () => {
  it("apollo_set_bio sets and clears the bio and is excluded from read-only mode", async () => {
    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>>();
    const fakeServer = {
      tool(
        name: string,
        _desc: string,
        _schema: unknown,
        _ann: unknown,
        cb: (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }> }>,
      ) {
        handlers.set(name, cb);
      },
    } as unknown as McpServer;

    const seen: Array<{ method: string | undefined; url: string; body: unknown }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body)) as { bio: string };
      seen.push({ method: init?.method, url, body });
      return new Response(
        JSON.stringify({
          ok: true,
          bioMentions: body.bio.includes("@alex") ? [{ id: "u-2", username: "alex" }] : [],
        }),
        { status: 200 },
      );
    };
    const client = new ApolloClient({ token: "test-token", fetch: mockFetch });

    registerApolloReadTools(fakeServer, client);
    assert.equal(handlers.has("apollo_set_bio"), false);
    handlers.clear();

    registerApolloTools(fakeServer, client);
    const set = await handlers.get("apollo_set_bio")!({ bio: "Hello @alex" });
    assert.deepEqual(JSON.parse(set.content[0]!.text), {
      ok: true,
      bioMentions: [{ id: "u-2", username: "alex" }],
    });
    const cleared = await handlers.get("apollo_set_bio")!({ bio: "" });
    assert.deepEqual(JSON.parse(cleared.content[0]!.text), { ok: true, bioMentions: [] });
    assert.equal(seen.length, 2);
    for (const call of seen) {
      assert.equal(call.method, "POST");
      assert.ok(call.url.endsWith("/me/bio"));
    }
    assert.deepEqual(seen.map((call) => call.body), [{ bio: "Hello @alex" }, { bio: "" }]);
  });
});

describe("apollo_list_notifications cursor", () => {
  it("accepts skip as the list the live server sends, or as a number", () => {
    const schemas = new Map<string, Record<string, { safeParse(value: unknown): { success: boolean } }>>();
    const fakeServer = {
      tool(name: string, _description: string, schema: Record<string, { safeParse(value: unknown): { success: boolean } }>) {
        schemas.set(name, schema);
      },
    };
    registerApolloTools(fakeServer as never, {} as never);
    const skip = schemas.get("apollo_list_notifications")!.skip!;
    for (const value of [[], ["n-1"], [12], 3, undefined]) assert.equal(skip.safeParse(value).success, true, JSON.stringify(value));
    for (const value of ["n-1", -1, [{}]]) assert.equal(skip.safeParse(value).success, false, JSON.stringify(value));
  });
});
