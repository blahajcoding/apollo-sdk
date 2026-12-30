import { isRecord, type ApolloHttpTransport } from "./http.js";

/** Shared by listing and sending story collaborations or shares. */
export interface StoryShareRecipients {
  /** When listing: eligible user IDs. When sending: the requested user IDs. */
  recipients: string[];
  /** User IDs that have been sent this story in the requested mode. */
  sent: string[];
  isPublic: boolean;
}

export interface StoryCollaborators extends StoryShareRecipients {
  /** Number of collaboration invitations remaining for this story. */
  remaining: number;
}

export type StoryCollaborationAction = "revoke" | "join" | "hide";

/** Revoke returns status "revoked". Responses to join and hide are unverified live. */
export interface StoryCollaborationResponse {
  status?: string;
  [key: string]: unknown;
}

/** Story attachment on a chat Message. Polling or reading a chat returns it as message.storyCard. */
export interface MessageStoryCard {
  /** "tag" for a collaboration invitation; "share" for a sent story. */
  kind: "tag" | "share" | (string & {});
  /** Story ID. May be absent after the original story is deleted. */
  id?: string;
  /** Observed: "sent" (sender's view), "pending" (invitee's view). */
  status?: string;
  audience?: "friends" | "public" | (string & {});
  /** Unix timestamp in seconds. */
  expires?: number;
}

function validId(value: string, name: string): string {
  if (typeof value !== "string" || !value.trim() || value === "." || value === "..") {
    throw new Error(name + " must be a non-empty ID.");
  }
  return value.toLowerCase();
}

function storyPath(storyId: string, suffix: string): string {
  return "/stories/" + encodeURIComponent(validId(storyId, "storyId")) + "/" + suffix;
}

function parseRecipients(data: unknown, path: string, collaboration: boolean): StoryShareRecipients {
  if (
    !isRecord(data) ||
    !Array.isArray(data.recipients) ||
    !data.recipients.every((v) => typeof v === "string") ||
    !Array.isArray(data.sent) ||
    !data.sent.every((v) => typeof v === "string") ||
    typeof data.isPublic !== "boolean" ||
    (collaboration && typeof data.remaining !== "number")
  ) {
    throw new Error("POST " + path + " returned an invalid payload.");
  }
  return data as unknown as StoryShareRecipients;
}

export async function listRecipients(
  t: ApolloHttpTransport,
  storyId: string,
  mode: "invite" | "share",
): Promise<StoryShareRecipients> {
  const path = storyPath(storyId, "recipients");
  const res = await t.request<unknown>({ method: "POST", path, body: { mode } });
  return parseRecipients(res.data, path, mode === "invite");
}

export async function sendToRecipients(
  t: ApolloHttpTransport,
  storyId: string,
  userIds: string[],
  mode: "invite" | "share",
): Promise<StoryShareRecipients> {
  const path = storyPath(storyId, "share");
  if (!Array.isArray(userIds) || userIds.length === 0) {
    throw new Error("At least one user ID is required.");
  }
  const recipients = [...new Set(userIds.map((id) => validId(id, "userId")))];
  if (mode === "invite" && recipients.length > 10) {
    throw new Error("A story supports at most 10 collaboration invitations.");
  }
  const res = await t.request<unknown>({ method: "POST", path, body: { mode, recipients } });
  return parseRecipients(res.data, path, mode === "invite");
}

export async function respondToCollaboration(
  t: ApolloHttpTransport,
  storyId: string,
  action: StoryCollaborationAction,
  userId?: string,
): Promise<StoryCollaborationResponse> {
  const path = storyPath(storyId, "response");
  const body: { action: StoryCollaborationAction; person?: string } = { action };
  if (action === "revoke") body.person = validId(userId as string, "userId");
  const res = await t.request<unknown>({ method: "POST", path, body });
  if (!isRecord(res.data) || (action === "revoke" && typeof res.data.status !== "string")) {
    throw new Error("POST " + path + " returned an invalid payload.");
  }
  return res.data as StoryCollaborationResponse;
}
