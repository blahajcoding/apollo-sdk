import { createHash } from "node:crypto";
import type { ApolloClient } from "@blahajcoding/apollo-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const LIMITS = {
  messagesPerRoom: { env: "APOLLO_MCP_LIMIT_MESSAGES_PER_ROOM_PER_MINUTE", default: 6, window: MINUTE },
  messages: { env: "APOLLO_MCP_LIMIT_MESSAGES_PER_MINUTE", default: 20, window: MINUTE },
  duplicates: { env: "APOLLO_MCP_LIMIT_DUPLICATE_MESSAGES", default: 3, window: 10 * MINUTE },
  newRecipients: { env: "APOLLO_MCP_LIMIT_NEW_RECIPIENTS_PER_HOUR", default: 15, window: HOUR },
  friends: { env: "APOLLO_MCP_LIMIT_FRIEND_REQUESTS_PER_HOUR", default: 20, window: HOUR },
  otherWrites: { env: "APOLLO_MCP_LIMIT_OTHER_WRITES_PER_MINUTE", default: 30, window: MINUTE },
} as const;

type LimitName = keyof typeof LIMITS;

const DESCRIPTIONS: Record<LimitName, string> = {
  messagesPerRoom: "messages per minute per room",
  messages: "messages per minute overall",
  duplicates: "identical messages per 10 minutes",
  newRecipients: "new recipients per hour",
  friends: "friend requests per hour",
  otherWrites: "other writes per minute",
};

export const MESSAGE_TOOLS = new Set([
  "apollo_send_message",
  "apollo_reply_to_story",
  "apollo_reply_to_note",
  "apollo_edit_message",
  "apollo_send_voice_message",
  "apollo_send_video_message",
  "apollo_send_story",
  "apollo_invite_story_collaborators",
  "apollo_send_blast",
]);

const FANOUT_TOOLS = new Set(["apollo_send_story", "apollo_invite_story_collaborators", "apollo_send_blast"]);

export const FRIEND_TOOLS = new Set(["apollo_add_friend"]);

export interface RateLimitConfig {
  enabled: boolean;
  limits: Record<LimitName, number>;
}

function isOff(value: string | undefined): boolean {
  return ["off", "false", "0", "no", "disabled"].includes((value ?? "").trim().toLowerCase());
}

export function loadRateLimitConfig(env: NodeJS.ProcessEnv = process.env): RateLimitConfig {
  const enabled = !isOff(env.APOLLO_MCP_RATE_LIMITS);
  const limits = {} as Record<LimitName, number>;
  for (const name of Object.keys(LIMITS) as LimitName[]) {
    const spec = LIMITS[name];
    const raw = env[spec.env]?.trim();
    limits[name] = spec.default;
    if (!raw) continue;
    if (isOff(raw)) {
      limits[name] = Infinity;
    } else if (/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0) {
      limits[name] = Number(raw);
    } else {
      process.stderr.write(`[apollo-mcp] Ignoring invalid ${spec.env}; using ${spec.default}.` + "\n");
    }
  }
  return { enabled, limits };
}

type State = ReturnType<ApolloClient["getCachedState"]>;

interface MessageEvent {
  at: number;
  targets: string[];
  count: number;
}

export interface RateLimitError {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
}

export interface Reservation {
  error?: RateLimitError;
  learn?: (roomId: string, messageSeq?: unknown) => void;
}

function clean(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = String(value).trim().toLowerCase();
  return s || null;
}

export function normalizeMessageText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function textHash(text: string): string | null {
  const normalized = normalizeMessageText(text);
  return normalized ? createHash("sha256").update(normalized).digest("hex") : null;
}

/** Seconds until a sliding window can accept cost more events; 0 if it can now, -1 if cost exceeds the limit. */
function waitFor(times: number[], now: number, window: number, limit: number, cost = 1): number {
  if (cost > limit) return -1;
  if (!Number.isFinite(limit)) return 0;
  const active = times.filter((t) => now - t < window).sort((a, b) => a - b);
  const excess = active.length + cost - limit;
  if (excess <= 0) return 0;
  const expires = active[excess - 1]! + window;
  return Math.max(1, Math.ceil((expires - now) / SECOND));
}

export class WriteRateLimiter {
  private readonly config: RateLimitConfig;
  private readonly now: () => number;
  private messages: MessageEvent[] = [];
  private texts: Array<{ at: number; hash: string }> = [];
  private newRecipients: number[] = [];
  private lastMessaged = new Map<string, number>();
  private friends: number[] = [];
  private other: number[] = [];
  private parents = new Map<string, string>();
  private messageRooms = new Map<string, string>();

  constructor(options: { config?: RateLimitConfig; now?: () => number } = {}) {
    this.config = options.config ?? loadRateLimitConfig();
    this.now = options.now ?? Date.now;
  }

  reset(): void {
    this.messages = [];
    this.texts = [];
    this.newRecipients = [];
    this.lastMessaged.clear();
    this.friends = [];
    this.other = [];
    this.parents.clear();
    this.messageRooms.clear();
  }

  private root(key: string): string {
    let current = key;
    while (true) {
      const parent = this.parents.get(current);
      if (parent === undefined || parent === current) return current;
      current = parent;
    }
  }

  private link(a: string, b: string): void {
    const ra = this.root(a);
    const rb = this.root(b);
    if (ra === rb) return;
    const [keep, drop] = rb.startsWith("room:") && !ra.startsWith("room:") ? [rb, ra] : [ra, rb];
    this.parents.set(drop, keep);
    const ka = this.lastMessaged.get(keep);
    const da = this.lastMessaged.get(drop);
    if (da !== undefined) {
      this.lastMessaged.set(keep, Math.max(ka ?? da, da));
      this.lastMessaged.delete(drop);
    }
  }

  private rememberMessage(seq: string, room: string): void {
    this.messageRooms.delete(seq);
    this.messageRooms.set(seq, room);
    if (this.messageRooms.size > 5000) {
      const first = this.messageRooms.keys().next().value;
      if (first !== undefined) this.messageRooms.delete(first);
    }
  }

  private syncState(state: State | undefined): void {
    if (!state) return;
    for (const room of state.rooms ?? []) {
      if (!room || typeof room.id !== "string") continue;
      const roomKey = "room:" + room.id.trim().toLowerCase();
      if (!room.group && !room.pastGroup && Array.isArray(room.members) && room.members.length === 1) {
        const member = room.members[0];
        if (typeof member === "string") {
          this.link(roomKey, "user:" + member.trim().toLowerCase());
        } else if (member) {
          if (member.id) this.link(roomKey, "user:" + String(member.id).trim().toLowerCase());
          if (member.username) this.link(roomKey, "username:" + String(member.username).trim().replace(/^@/, "").toLowerCase());
        }
      }
      for (const message of room.messages ?? []) {
        if (message && message.sent && message.seq !== undefined) {
          this.rememberMessage(String(message.seq), roomKey);
        }
      }
    }
    for (const user of state.friends ?? []) {
      if (user?.id && user.username) {
        this.link("user:" + user.id.trim().toLowerCase(), "username:" + user.username.trim().replace(/^@/, "").toLowerCase());
      }
    }
  }

  private prune(now: number): void {
    this.messages = this.messages.filter((e) => now - e.at < MINUTE);
    this.texts = this.texts.filter((e) => now - e.at < 10 * MINUTE);
    this.newRecipients = this.newRecipients.filter((t) => now - t < HOUR);
    this.friends = this.friends.filter((t) => now - t < HOUR);
    this.other = this.other.filter((t) => now - t < MINUTE);
    for (const [key, at] of this.lastMessaged) {
      if (now - at >= DAY) this.lastMessaged.delete(key);
    }
  }

  private targets(tool: string, args: Record<string, unknown>): string[] {
    let raw: string[] = [];
    if (FANOUT_TOOLS.has(tool)) {
      const list = tool === "apollo_send_blast" ? args.recipientIDs : args.userIds;
      if (Array.isArray(list)) {
        raw = list.map(clean).filter((v): v is string => v !== null).map((v) => "user:" + v);
      }
    } else if (clean(args.roomId)) {
      raw = ["room:" + clean(args.roomId)];
    } else if (tool === "apollo_edit_message") {
      const room = this.messageRooms.get(String(args.messageSeq));
      if (room) raw = [room];
    } else if (clean(args.userId)) {
      raw = ["user:" + clean(args.userId)];
    } else if (typeof args.username === "string") {
      const username = clean(args.username.trim().replace(/^@/, ""));
      if (username) raw = ["username:" + username];
    }
    return raw.map((k) => this.root(k));
  }

  /** Check every applicable limit and, only if all pass, record the write atomically. Never queues. */
  consume(tool: string, args: Record<string, unknown> = {}, state?: State): Reservation {
    if (!this.config.enabled) return {};
    const now = this.now();
    this.prune(now);
    const checks: Array<{ name: LimitName; wait: number }> = [];
    const add = (name: LimitName, times: number[], cost = 1) => {
      if (cost === 0) return;
      const wait = waitFor(times, now, LIMITS[name].window, this.config.limits[name], cost);
      if (wait !== 0) checks.push({ name, wait });
    };
    const failure = (): RateLimitError | undefined => {
      if (!checks.length) return undefined;
      const rank = (w: number) => (w === -1 ? Infinity : w);
      checks.sort((a, b) => {
        const x = rank(b.wait);
        const y = rank(a.wait);
        return x === y ? 0 : x > y ? 1 : -1;
      });
      const worst = checks[0]!;
      const limit = `${this.config.limits[worst.name]} ${DESCRIPTIONS[worst.name]}`;
      const text = worst.wait === -1
        ? `Rate limited: ${limit}. This call has too many recipients; send to fewer at once.`
        : `Rate limited: ${limit}. Try again in ${worst.wait} seconds.`;
      return { isError: true, content: [{ type: "text", text }] };
    };

    if (MESSAGE_TOOLS.has(tool)) {
      this.syncState(state);
      const targets = this.targets(tool, args);
      // A weekly Blast is one server-defined broadcast to mutual friends. Count it as one message
      // overall and don't use up the new-recipient allowance, so a normal Blast stays possible.
      const isBlast = tool === "apollo_send_blast";
      const cost = isBlast ? 1 : Math.max(1, targets.length);

      for (const target of new Set(targets)) {
        const inRoom = this.messages.flatMap((e) =>
          e.targets.filter((t) => this.root(t) === target).map(() => e.at),
        );
        add("messagesPerRoom", inRoom, targets.filter((t) => t === target).length);
      }
      const allMessages = this.messages.flatMap((e) => Array<number>(e.count).fill(e.at));
      add("messages", allMessages, cost);

      const hash = typeof args.text === "string" ? textHash(args.text) : null;
      if (hash) add("duplicates", this.texts.filter((e) => e.hash === hash).map((e) => e.at));

      // Edits change an existing message and don't contact a new recipient.
      const fresh = tool === "apollo_edit_message"
        ? []
        : [...new Set(targets)].filter((t) => {
            const last = this.lastMessaged.get(t);
            return last === undefined || now - last >= DAY;
          });
      if (!isBlast) add("newRecipients", this.newRecipients, fresh.length);

      const error = failure();
      if (error) return { error };

      this.messages.push({ at: now, targets, count: cost });
      if (hash) this.texts.push({ at: now, hash });
      if (!isBlast) {
        for (let i = 0; i < fresh.length; i++) this.newRecipients.push(now);
      }
      if (tool !== "apollo_edit_message" && !isBlast) {
        for (const t of targets) this.lastMessaged.set(t, now);
      }
      return {
        learn: (roomId: string, messageSeq?: unknown) => {
          const room = clean(roomId);
          if (!room) return;
          const key = "room:" + room;
          if (targets.length === 1) this.link(targets[0]!, key);
          if (messageSeq !== undefined && messageSeq !== null) {
            this.rememberMessage(String(messageSeq), this.root(key));
          }
        },
      };
    }

    if (FRIEND_TOOLS.has(tool)) {
      add("friends", this.friends);
      const error = failure();
      if (error) return { error };
      this.friends.push(now);
      return {};
    }

    add("otherWrites", this.other);
    const error = failure();
    if (error) return { error };
    this.other.push(now);
    return {};
  }
}

let shared: WriteRateLimiter | undefined;

/** One limiter for the whole process, shared by every HTTP session and stdio. */
export function sharedWriteRateLimiter(): WriteRateLimiter {
  shared ??= new WriteRateLimiter();
  return shared;
}

/** Wrap tool registration so every callback checks the limiter before running. */
export function rateLimitedServer(
  server: McpServer,
  client: Pick<ApolloClient, "getCachedState"> | undefined,
  limiter?: WriteRateLimiter,
): McpServer {
  return new Proxy(server, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop !== "tool" || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (...registration: unknown[]) => {
        const name = String(registration[0]);
        const index = registration.length - 1;
        const callback = registration[index];
        if (typeof callback === "function") {
          registration[index] = async (...args: unknown[]) => {
            const active = limiter ?? sharedWriteRateLimiter();
            const input = args[0] && typeof args[0] === "object" ? (args[0] as Record<string, unknown>) : {};
            let state: State | undefined;
            if (MESSAGE_TOOLS.has(name) && typeof client?.getCachedState === "function") {
              state = client.getCachedState();
            }
            const reservation = active.consume(name, input, state);
            if (reservation.error) return reservation.error;
            const result = await callback(...args);
            if (reservation.learn && result && typeof result === "object" && !(result as { isError?: boolean }).isError) {
              try {
                const block = (result as { content?: Array<{ type?: string; text?: string }> }).content?.[0];
                if (block?.type === "text" && block.text) {
                  const data = JSON.parse(block.text) as Record<string, unknown>;
                  const room = typeof data.roomId === "string" ? data.roomId : typeof input.roomId === "string" ? input.roomId : null;
                  if (room) reservation.learn(room, data.seq ?? data.messageSeq);
                }
              } catch {
                // Alias learning is best effort; the write itself already happened.
              }
            }
            return result;
          };
        }
        return Reflect.apply(value, target, registration);
      };
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}
