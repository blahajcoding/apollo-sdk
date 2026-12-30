import { isRecord } from "./http.js";

/** "nobody" means only you can see the profile field, or no one can message you. */
export const PRIVACY_AUDIENCES = ["everyone", "friends", "nobody"] as const;
export type PrivacyAudience = (typeof PRIVACY_AUDIENCES)[number];
export type MessagePrivacyAudience = PrivacyAudience;

export interface PrivacySettings {
  age: PrivacyAudience;
  bio: PrivacyAudience;
  friendCount: PrivacyAudience;
  messages: MessagePrivacyAudience;
}

export type SetPrivacyOptions = Partial<PrivacySettings>;

export interface ChatPreferences {
  typing: boolean;
  receipts: boolean;
}

export type SetChatPreferencesOptions = Partial<ChatPreferences>;

export interface PrivacySettingsResponse {
  profilePrivacy: PrivacySettings;
}

export interface ChatPreferencesResponse {
  chatActivity: ChatPreferences;
}

export interface BlastsMutedResponse {
  muted: boolean;
}

export const PRIVACY_FIELDS = ["age", "bio", "friendCount", "messages"] as const;

export function parsePrivacySettings(value: unknown, source: string): PrivacySettings {
  if (
    !isRecord(value) ||
    !PRIVACY_FIELDS.every(
      (key) => typeof value[key] === "string" && (PRIVACY_AUDIENCES as readonly unknown[]).includes(value[key]),
    )
  ) {
    throw new Error(source + " returned missing or invalid privacy settings.");
  }
  return {
    age: value.age as PrivacyAudience,
    bio: value.bio as PrivacyAudience,
    friendCount: value.friendCount as PrivacyAudience,
    messages: value.messages as MessagePrivacyAudience,
  };
}

export function parseChatPreferences(value: unknown, source: string): ChatPreferences {
  if (!isRecord(value) || typeof value.typing !== "boolean" || typeof value.receipts !== "boolean") {
    throw new Error(source + " returned missing or invalid chat preferences.");
  }
  return { typing: value.typing, receipts: value.receipts };
}

export function validateSettingsPatch(value: unknown, kind: "privacy" | "chat"): void {
  const name = kind === "privacy" ? "setPrivacy" : "setChatPreferences";
  if (!isRecord(value)) throw new Error(name + " requires an object.");
  const allowed: readonly string[] = kind === "privacy" ? PRIVACY_FIELDS : ["typing", "receipts"];
  for (const [key, v] of Object.entries(value)) {
    if (!allowed.includes(key)) throw new Error(name + " does not support the field " + key + ".");
    if (v === undefined) continue;
    if (kind === "privacy") {
      if (!(PRIVACY_AUDIENCES as readonly unknown[]).includes(v)) {
        throw new Error(name + " requires " + key + " to be everyone, friends, or nobody.");
      }
    } else if (typeof v !== "boolean") {
      throw new Error(name + " requires " + key + " to be a boolean.");
    }
  }
}
