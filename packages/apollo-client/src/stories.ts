import { isRecord, type ApolloHttpTransport } from "./http.js";
import type { OkResponse } from "./types.js";

export type StoryVoteValue = -1 | 0 | 1;

function storyPath(storyId: string): string {
  if (typeof storyId !== "string" || !storyId.trim() || storyId === "." || storyId === "..") {
    throw new Error("storyId must be a valid non-empty UUID.");
  }
  return "/stories/" + encodeURIComponent(storyId.toLowerCase());
}

/**
 * POST /stories/{storyId} — pin or unpin one of your own stories on your profile (up to 12 pinned).
 * Body: { action: "pin", pinned: boolean }.
 */
export async function pinStory(
  t: ApolloHttpTransport,
  storyId: string,
  pinned: boolean,
): Promise<OkResponse> {
  if (typeof pinned !== "boolean") throw new Error("pinned must be a boolean.");
  const path = storyPath(storyId);
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: { action: "pin", pinned },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " (pin) returned an invalid payload.");
  return res.data as OkResponse;
}

/**
 * POST /stories/{storyId} — change one of your own stories between public and friends-only.
 * Body: { action: "audience", public: boolean }.
 */
export async function setStoryAudience(
  t: ApolloHttpTransport,
  storyId: string,
  isPublic: boolean,
): Promise<OkResponse> {
  if (typeof isPublic !== "boolean") throw new Error("isPublic must be a boolean.");
  const path = storyPath(storyId);
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: { action: "audience", public: isPublic },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " (audience) returned an invalid payload.");
  return res.data as OkResponse;
}

/**
 * POST /stories/{storyId} — upvote (1), downvote (-1), or clear (0) your vote on a story.
 * Body: { vote: -1 | 0 | 1 }.
 */
export async function voteStory(
  t: ApolloHttpTransport,
  storyId: string,
  vote: StoryVoteValue,
): Promise<OkResponse> {
  if (vote !== -1 && vote !== 0 && vote !== 1) {
    throw new Error("vote must be -1 (downvote), 0 (clear), or 1 (upvote).");
  }
  const path = storyPath(storyId);
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: { vote },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " (vote) returned an invalid payload.");
  return res.data as OkResponse;
}
