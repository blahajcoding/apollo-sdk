import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApolloApiError, ApolloClient, type FetchLike } from "../src/index.js";

function setup() {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const invited = new Set<string>();
  const shared = new Set<string>();
  const control: { override?: unknown; fail?: boolean } = {};
  const fetch: FetchLike = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method ?? "GET", path, ...(body !== undefined ? { body } : {}) });
    if (control.fail) return new Response(JSON.stringify({ error: "This story is no longer available." }), { status: 404 });
    if ("override" in control) return new Response(JSON.stringify(control.override));
    const invite = body?.mode === "invite";
    const set = invite ? invited : shared;
    const result = (recipients: string[]) => ({
      recipients,
      sent: [...set],
      ...(invite ? { remaining: 10 - invited.size } : {}),
      isPublic: false,
    });
    if (path === "/stories/story-a/recipients") return new Response(JSON.stringify(result(["friend-a", "friend-b"])));
    if (path === "/stories/story-a/share") {
      for (const id of body.recipients) set.add(id);
      return new Response(JSON.stringify(result(body.recipients)));
    }
    if (path === "/stories/story-a/response") {
      if (body.action === "revoke") {
        invited.delete(body.person);
        return new Response(JSON.stringify({ status: "revoked" }));
      }
      return new Response(JSON.stringify({ status: body.action === "join" ? "listed" : "hidden" }));
    }
    throw new Error("Unexpected path: " + path);
  };
  return { client: new ApolloClient({ token: "tok", fetch }), calls, control };
}

describe("ApolloClient story collaborations and sharing (offline mocked fetch)", () => {
  it("lists, invites, and revokes collaborators on an existing story", async () => {
    const { client, calls } = setup();
    assert.deepEqual(await client.getStoryCollaborators("STORY-A"), {
      recipients: ["friend-a", "friend-b"], sent: [], remaining: 10, isPublic: false,
    });
    assert.deepEqual(await client.inviteStoryCollaborators("story-a", ["FRIEND-A", "friend-a"]), {
      recipients: ["friend-a"], sent: ["friend-a"], remaining: 9, isPublic: false,
    });
    assert.deepEqual(await client.removeStoryCollaborator("story-a", "FRIEND-A"), { status: "revoked" });
    assert.deepEqual((await client.getStoryCollaborators("story-a")).sent, []);
    assert.deepEqual(calls, [
      { method: "POST", path: "/stories/story-a/recipients", body: { mode: "invite" } },
      { method: "POST", path: "/stories/story-a/share", body: { mode: "invite", recipients: ["friend-a"] } },
      { method: "POST", path: "/stories/story-a/response", body: { action: "revoke", person: "friend-a" } },
      { method: "POST", path: "/stories/story-a/recipients", body: { mode: "invite" } },
    ]);
  });

  it("sends a story separately from collaboration invitations", async () => {
    const { client, calls } = setup();
    assert.deepEqual(await client.getStoryShareRecipients("story-a"), {
      recipients: ["friend-a", "friend-b"], sent: [], isPublic: false,
    });
    assert.deepEqual(await client.sendStory("story-a", ["friend-a", "friend-b"]), {
      recipients: ["friend-a", "friend-b"], sent: ["friend-a", "friend-b"], isPublic: false,
    });
    assert.deepEqual(calls, [
      { method: "POST", path: "/stories/story-a/recipients", body: { mode: "share" } },
      { method: "POST", path: "/stories/story-a/share", body: { mode: "share", recipients: ["friend-a", "friend-b"] } },
    ]);
    assert.deepEqual((await client.getStoryCollaborators("story-a")).sent, []);
  });

  it("sends invitee actions without a person", async () => {
    const { client, calls } = setup();
    await client.acceptStoryCollaboration("story-a");
    await client.hideStoryCollaboration("story-a");
    assert.deepEqual(calls, [
      { method: "POST", path: "/stories/story-a/response", body: { action: "join" } },
      { method: "POST", path: "/stories/story-a/response", body: { action: "hide" } },
    ]);
  });

  it("rejects invalid input before sending requests", async () => {
    const { client, calls } = setup();
    await assert.rejects(() => client.getStoryCollaborators(""), /storyId/);
    await assert.rejects(() => client.getStoryShareRecipients(".."), /storyId/);
    await assert.rejects(() => client.inviteStoryCollaborators("story-a", []), /at least one/i);
    await assert.rejects(() => client.sendStory("story-a", [""]), /userId/);
    await assert.rejects(() => client.sendStory("story-a", [] as string[]), /at least one/i);
    await assert.rejects(
      () => client.inviteStoryCollaborators("story-a", Array.from({ length: 11 }, (_, i) => "user-" + i)),
      /at most 10/,
    );
    await assert.rejects(() => client.removeStoryCollaborator("story-a", ""), /userId/);
    await assert.rejects(() => client.acceptStoryCollaboration(""), /storyId/);
    assert.equal(calls.length, 0);
  });

  it("reports malformed responses and propagates API errors", async () => {
    const { client, control } = setup();
    control.override = { recipients: [], sent: [], isPublic: false };
    await assert.rejects(() => client.getStoryCollaborators("story-a"), /invalid payload/);
    assert.deepEqual(await client.getStoryShareRecipients("story-a"), { recipients: [], sent: [], isPublic: false });
    await assert.rejects(() => client.removeStoryCollaborator("story-a", "friend-a"), /invalid payload/);
    control.override = [];
    await assert.rejects(() => client.sendStory("story-a", ["friend-a"]), /invalid payload/);
    control.fail = true;
    await assert.rejects(() => client.inviteStoryCollaborators("story-a", ["friend-a"]), ApolloApiError);
  });
});
