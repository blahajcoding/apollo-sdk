import { isRecord, type ApolloHttpTransport } from "./http.js";

export interface GroupPreview {
  name?: string | null;
  count: number;
  member: boolean;
}

export interface GroupInviteLink {
  /** Invitation UUID. This is the part after # in an https group link. */
  code: string;
  link?: string;
  [key: string]: unknown;
}

export interface GroupJoinResult {
  id?: string;
  [key: string]: unknown;
}

export interface GroupMutationResult {
  [key: string]: unknown;
}

export type GroupAccessMode = "open" | "close" | "replace";

export interface UpdateGroupDetailsOptions {
  name?: string;
  /** Current group.revision. Required by the app's request. */
  revision: number;
  /** Base64 image. */
  photo?: string;
  removePhoto?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validId(value: string, name: string): string {
  if (typeof value !== "string" || !value.trim() || value === "." || value === "..") {
    throw new Error(name + " must be a non-empty ID.");
  }
  return value.toLowerCase();
}

function roomPath(roomId: string, suffix: string): string {
  return "/rooms/" + encodeURIComponent(validId(roomId, "roomId")) + "/" + suffix;
}

/**
 * Extract the invitation UUID from a pasted group link or a bare code.
 * Accepted forms, from the app's parser:
 * - a bare UUID
 * - an https URL whose fragment (the part after #) is a UUID
 * - friends://group/<uuid>
 */
export function parseGroupInviteCode(input: string): string {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("Paste the full Apollo group link, including the part after #.");
  }
  const text = input.trim();
  if (UUID.test(text)) return text.toLowerCase();

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("Paste the full Apollo group link, including the part after #.");
  }
  if (url.username || url.password || url.search) {
    throw new Error("Paste the full Apollo group link, including the part after #.");
  }
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme === "https") {
    const fragment = decodeURIComponent(url.hash.replace(/^#/, ""));
    if (UUID.test(fragment)) return fragment.toLowerCase();
  }
  if (scheme === "friends" && url.hostname.toLowerCase() === "group" && !url.hash) {
    const path = url.pathname.replace(/^\//, "");
    if (UUID.test(path)) return path.toLowerCase();
  }
  throw new Error("Paste the full Apollo group link, including the part after #.");
}

export async function previewGroup(t: ApolloHttpTransport, linkOrCode: string): Promise<GroupPreview> {
  const code = parseGroupInviteCode(linkOrCode);
  const res = await t.request<unknown>({ method: "POST", path: "/groups/preview", body: { code } });
  const data = res.data;
  if (
    !isRecord(data) ||
    typeof data.count !== "number" ||
    typeof data.member !== "boolean" ||
    (data.name !== undefined && data.name !== null && typeof data.name !== "string")
  ) {
    throw new Error("POST /groups/preview returned an invalid payload.");
  }
  return data as unknown as GroupPreview;
}

export async function joinGroup(t: ApolloHttpTransport, linkOrCode: string): Promise<GroupJoinResult> {
  const code = parseGroupInviteCode(linkOrCode);
  const res = await t.request<unknown>({ method: "POST", path: "/groups/join", body: { code } });
  if (!isRecord(res.data)) throw new Error("POST /groups/join returned an invalid payload.");
  return res.data as GroupJoinResult;
}

export async function getInviteLink(t: ApolloHttpTransport, roomId: string): Promise<GroupInviteLink> {
  const path = roomPath(roomId, "invite");
  const res = await t.request<unknown>({ method: "GET", path });
  if (!isRecord(res.data)) throw new Error("GET " + path + " returned an invalid payload.");
  return res.data as GroupInviteLink;
}

export async function setAccess(
  t: ApolloHttpTransport,
  roomId: string,
  mode: GroupAccessMode,
  revision: number,
): Promise<GroupMutationResult> {
  if (mode !== "open" && mode !== "close" && mode !== "replace") {
    throw new Error("Group access mode must be open, close, or replace.");
  }
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error("revision must be a non-negative integer.");
  }
  const path = roomPath(roomId, "access");
  const res = await t.request<unknown>({ method: "POST", path, body: { mode, revision } });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as GroupMutationResult;
}

export async function updateDetails(
  t: ApolloHttpTransport,
  roomId: string,
  options: UpdateGroupDetailsOptions,
): Promise<GroupMutationResult> {
  if (!options || typeof options !== "object") throw new Error("updateGroupDetails requires options.");
  if (!Number.isSafeInteger(options.revision) || options.revision < 0) {
    throw new Error("revision must be a non-negative integer.");
  }
  if (options.photo !== undefined && options.removePhoto) {
    throw new Error("updateGroupDetails cannot set photo and removePhoto together.");
  }
  if (options.name !== undefined && typeof options.name !== "string") {
    throw new Error("name must be a string.");
  }
  if (options.name !== undefined && options.name.length > 50) {
    throw new Error("Use 50 characters or fewer.");
  }
  const body: Record<string, unknown> = { revision: options.revision };
  if (options.name !== undefined) body.name = options.name;
  if (options.photo !== undefined) body.photo = options.photo;
  if (options.removePhoto) body.removePhoto = true;
  const path = roomPath(roomId, "details");
  const res = await t.request<unknown>({ method: "POST", path, body });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as GroupMutationResult;
}

export async function addMember(
  t: ApolloHttpTransport,
  roomId: string,
  friendId: string,
): Promise<GroupMutationResult> {
  const path = roomPath(roomId, "add");
  const res = await t.request<unknown>({
    method: "POST",
    path,
    body: { friend: validId(friendId, "friendId") },
  });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as GroupMutationResult;
}

export async function leaveGroup(t: ApolloHttpTransport, roomId: string): Promise<GroupMutationResult> {
  const path = roomPath(roomId, "leave");
  const res = await t.request<unknown>({ method: "POST", path, body: {} });
  if (!isRecord(res.data)) throw new Error("POST " + path + " returned an invalid payload.");
  return res.data as GroupMutationResult;
}

export async function getPhoto(
  t: ApolloHttpTransport,
  roomId: string,
): Promise<{ data: Uint8Array; contentType: string }> {
  const path = roomPath(roomId, "photo");
  return t.requestBinary(path);
}
