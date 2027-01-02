import type { MessageStoryCard } from "./collaborations.js";

/**
 * Typed JSON models for Apollo Social (com.asherdipps.Friends.dev v1.0.2).
 * Recovered from Swift Codable field descriptors (SHAPES.md).
 */

export type Timestamp = string | number;

/** The server sends some booleans as `true`/`false` and others as `1`/`0`. Test them for truthiness, not with `=== true`. */
export type WireBoolean = boolean | 0 | 1;

export interface UserMention {
  id: string;
  username: string;
}

export interface ProfilePrivacy {
  age?: string | boolean;
  bio?: string | boolean;
  friendCount?: string | boolean;
  messages?: string | boolean;
}

/** FD#408 / FD#431 */
export interface UserProfile {
  id: string;
  name: string;
  username: string;
  age?: number;
  birthday?: string;
  revision?: string | number;
  lastSeen?: Timestamp;
  localPicture?: string;
  canMessage?: boolean;
  verified?: boolean;
  /** Sent with people in discovery results. */
  mutualCount?: number;
}

/** FD#409 / FD#432 */
export interface MessageReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

/** FD#449 / FD#466 */
export interface MessageQuote {
  seq: number;
  sender: string;
  text?: string;
  image?: string;
  gifID?: string;
  voiceDuration?: number;
  videoDuration?: number;
}

/** Note reference on a received chat message. The original note text is not included. */
export interface MessageNoteReply {
  /** ID of the note being replied to. */
  id: string;
}

/** FD#448 / FD#459 */
export interface Message {
  clientID?: string;
  seq: number;
  sender: string;
  text?: string;
  sent?: boolean;
  created: Timestamp;
  image?: string;
  mentions?: UserMention[];
  blast?: boolean;
  gifID?: string;
  voiceDuration?: number;
  videoDuration?: number;
  snap?: boolean;
  opened?: boolean;
  expired?: boolean;
  reactions?: MessageReaction[];
  /** A MessageStoryCard for collaboration invitations and shared stories. */
  storyCard?: MessageStoryCard;
  /** Present when this message replies to a note. Match id against GET /state notes[].id. */
  noteReply?: MessageNoteReply;
  receipts?: unknown;
  needsDelivery?: boolean;
  needsRead?: boolean;
  unsent?: boolean;
  /** Number of edits. Equals the message's current edit revision. Absent on an unedited message (revision 0). */
  editCount?: number;
  reply?: MessageQuote;
}

export interface GroupDetails {
  creator?: string | null;
  /** Null when the group has no custom name and member names are shown. */
  name?: string | null;
  revision?: number;
  /** Live replies use 0 when there is no custom photo. */
  picture?: string | number;
  isPublic?: boolean;
}

/** FD#446 / FD#460 */
export interface Room {
  id: string;
  members: Array<string | UserProfile>;
  /** Live replies send only whether there are unread messages, not how many. */
  unread: boolean | number;
  messages: Message[];
  canSend: boolean;
  pastGroup?: boolean;
  group?: GroupDetails;
  typing?: string[];
  /** Manual unread marker (a client UUID) set by POST /rooms/{roomId}/unread. Absent otherwise. */
  reminder?: string;
  revision?: number;
  pulse?: unknown;
  hasEarlier?: boolean;
  clearedThrough?: number;
  /** Present while the chat is pinned. */
  pinPriority?: number;
  /** -1 = muted until turned back on; otherwise Unix seconds when the mute ends. Absent when not muted. */
  mutedUntil?: number;
}

/** FD#447 / FD#467 */
export interface RoomHistoryResponse {
  messages: Message[];
  hasEarlier: boolean;
  clearedThrough?: number;
  revision?: number;
}

/** Result of POST /stories/{storyId}/poll. */
export interface StoryPollResult {
  closed: boolean;
  /** Zero-based index of the caller's selected option. */
  choice: number | null;
  /** Vote counts, one per poll option. */
  counts: number[];
}

/** Result of GET /stories/{storyId}/poll. Counts and choice are included only when visible to the caller. */
export interface StoryPollReadResult {
  closed: boolean;
  choice?: number | null;
  counts?: number[];
}

export interface StoryPoll {
  question?: string;
  options?: string[];
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  aspect?: number;
  closed?: boolean;
  /** Zero-based index of the current user's selected option, when provided by the API. */
  choice?: number | null;
  /** Per-option vote counts, when provided by the API. */
  counts?: number[];
}

/** The original story inside a reshare. `image` and `video` are 0/1 flags; the media is at `/stories/{id}` of this id. */
export interface StoryEmbed {
  id: string;
  author: string | UserProfile;
  expires?: Timestamp;
  image?: string | number;
  video?: string | number;
  text?: string | null;
}

/** FD#445 / FD#458 */
export interface Story {
  id: string;
  /** Live replies send the author's profile, not just an id. Use `personId()` to get the id either way. */
  author: string | UserProfile;
  text?: string;
  score?: number;
  vote?: number;
  image?: string;
  public: WireBoolean;
  created: Timestamp;
  viewed: WireBoolean;
  viewCount?: number;
  otherUpvotes?: number;
  poll?: StoryPoll;
  /** `1` when there is a video to download, see `getStoryMedia()`. */
  video?: string | number;
  musicId?: string;
  songLink?: string;
  musicVolume?: number;
  originalVolume?: number;
  mentions?: UserMention[];
  collaborators?: Array<string | UserProfile>;
  /** The original story, when this one is a reshare. */
  embed?: StoryEmbed | null;
}

/** FD#497 / FD#499 */
export interface StoryViewer {
  person: UserProfile;
  viewedAt: Timestamp;
}

/** FD#496 / FD#498 */
export interface StoryViewersResponse {
  viewers: StoryViewer[];
}

export type EventVisibility = "public" | "friends" | "private";

/** FD#450 / FD#461 */
export interface MeetupEvent {
  id: string;
  title: string;
  location?: string;
  date: Timestamp;
  going?: number | boolean | string;
  host?: string | UserProfile;
  attendees?: Array<string | UserProfile>;
  /** `1` when there is a cover, served by `GET /events/{id}/photo`. */
  image?: string | number;
  visibility?: EventVisibility | string;
  invitees?: Array<string | UserProfile>;
  invited?: WireBoolean;
  latitude?: number | null;
  longitude?: number | null;
  revision?: number;
  coverRevision?: number;
}

export interface FriendRequest {
  userId: string;
  username: string | null;
  name: string | null;
  /** Present only when the request or a matching request notification has a time. */
  created?: Timestamp;
}

export interface FriendRequests {
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
}

/** FD#250 / FD#260 */
export interface NotificationItem {
  id: string | number;
  /** Seen live: "rsvp", "request", "accepted", "message". */
  kind: string;
  /** Live replies send the id; the name and photo revision are in `name` and `revision`. Null for some RSVPs. */
  actor?: string | UserProfile | null;
  name?: string | null;
  created: Timestamp;
  seen: WireBoolean;
  roomID?: string | null;
  eventID?: string | null;
  eventTitle?: string | null;
  seq?: number | null;
  preview?: string | null;
  revision?: string | number | null;
  opened?: WireBoolean;
  invited?: WireBoolean | null;
  responseCount?: number;
}

export type NotificationSkip = number | Array<string | number>;

/** FD#257 / FD#263 */
export interface NotificationCursor {
  before?: string | number;
  /** Live replies send a list. Pass it back unchanged. */
  skip?: NotificationSkip;
}

/** FD#258 / FD#262 */
export interface NotificationsHistoryResponse {
  items: NotificationItem[];
  more: boolean;
  through?: string | number;
  cursor?: NotificationCursor | null;
}

export interface BlastStatus {
  nextAvailable?: Timestamp;
  muted?: boolean;
}

export interface ChatActivitySettings {
  typing?: boolean;
  receipts?: boolean;
}

/** FD#444 / FD#465 */
export interface AppState {
  friends: UserProfile[];
  incoming: UserProfile[];
  outgoing: UserProfile[];
  blocked: UserProfile[];
  stories: Story[];
  notes?: Note[];
  rooms: Room[];
  notifications: NotificationItem[];
  unseenNotifications: number;
  events: MeetupEvent[];
  blast?: BlastStatus;
  profilePrivacy?: ProfilePrivacy;
  role?: string;
  canCancelEvents?: boolean;
  canRetryStories?: boolean;
  receiptRoutes?: boolean;
  canReportMessages?: boolean;
  canReportProfiles?: boolean;
  canReportEvents?: boolean;
  storyCards?: boolean;
  chatVideos?: boolean;
  groupDetails?: boolean;
  publicGroups?: boolean;
  chatActivity?: ChatActivitySettings | boolean;
  messageControls?: boolean;
  lastAttended?: boolean;
  musicEnabled?: boolean;
  accountVerified?: boolean;
  chatPins?: boolean;
  collaborationInvites?: boolean;
  conversationSettings?: boolean;
  messageEditing?: boolean;
  storyReshares?: boolean;
  /** Build 65 flags. */
  sessionControls?: boolean;
  sharedUpvotes?: boolean;
  storyActivity?: boolean;
  customReactions?: boolean;
  profileHandles?: boolean;
  profileLinkOrder?: boolean;
  notificationMutes?: unknown[];
  storyWindow?: unknown;
  moreCircle?: unknown;
  morePublic?: unknown;
  accountApolloAffiliated?: boolean;
}

/** FD#324 / FD#336 */
export interface ProfileDetailResponse {
  profile: UserProfile;
  bio?: string;
  bioMentions?: UserMention[];
  pins?: Story[];
  friendCount?: number;
  stories?: Story[];
  canMessage?: boolean;
  profilePrivacy?: ProfilePrivacy;
}

/** FD#312 */
export interface DiscoverPerson {
  person: UserProfile;
  mutualCount?: number;
}

/** FD#311 / FD#323 */
export interface DiscoverResponse {
  people: Array<DiscoverPerson | UserProfile>;
  next?: string | null;
}

/** POST /login request */
export interface LoginRequest {
  provider: "google" | "apple";
  token: string;
}

/** FD#443 / FD#457 generic reply envelope */
export interface ApiReply {
  token?: string;
  nonce?: string;
  id?: string;
  seq?: number;
  profile?: UserProfile;
  reactions?: MessageReaction[];
  chatActivity?: unknown;
  viewCount?: number;
  mentions?: UserMention[];
  bioMentions?: UserMention[];
  profilePrivacy?: ProfilePrivacy;
  recipientCount?: number;
  nextAvailable?: Timestamp;
  muted?: boolean;
  revision?: number;
  coverRevision?: number;
  unseenNotifications?: number;
  replayed?: boolean;
  created?: Timestamp;
  isPublic?: boolean;
}

export interface OkResponse {
  ok?: boolean;
  [key: string]: unknown;
}

export interface SendMessageOptions {
  text?: string;
  clientID?: string;
  autoRead?: boolean;
  requestReceipts?: boolean;
  /** Base64-encoded JPEG chat photo attachment. */
  photo?: string;
  /** Base64-encoded JPEG view-once photo attachment (mutually exclusive with photo/gifID). */
  snap?: string;
  /** GIF identifier (Giphy ID or built-in Noto emoji ID such as "noto:1f525"). */
  gifID?: string;
  /** Seq of the message being replied to (actual wire key: replyTo). */
  replyTo?: number;
  /** @deprecated Use replyTo (integer message seq). Mapped to replyTo when replyTo is omitted. */
  reply?: MessageQuote;
  mentions?: UserMention[];
}

export interface StoryPollInput {
  question: string;
  /** 2 to 4 answer choices (server rejects outside 2–4 with "Add two to four answers."). */
  options: string[];
  /** Normalized X center (default 0.5). Required on the wire by the server. */
  x?: number;
  /** Normalized Y center (default 0.5). Required on the wire by the server. */
  y?: number;
  /** Sticker scale (default 1.0). Required on the wire by the server. */
  scale?: number;
  /** Sticker rotation (default 0). Required on the wire by the server. */
  rotation?: number;
  /** Sticker aspect ratio (default 0.75). Required on the wire by the server. */
  aspect?: number;
}

export interface CreateStoryOptions {
  photo?: string;
  /**
   * Base64 finalized H.264 MP4 story video, or the bytes. Requires `photo`, which is the JPEG preview.
   * At most 10 seconds and 5,000,000 bytes.
   */
  video?: string | Uint8Array;
  /** Words of the story. The server requires this field, so it is sent as an empty string when omitted. */
  text?: string;
  isPublic?: boolean;
  clientID?: string;
  overlayText?: string;
  notifyTags?: string[];
  /** Optional interactive poll sticker attached to the story. */
  poll?: StoryPollInput;
  /**
   * Optional Apple Music song mention: accepts either an Apple Music / iTunes song URL
   * (e.g. https://music.apple.com/us/song/... or .../album/...?i=<trackId>)
   * or canonical `apple:<cc>:<trackId>`. Mutually exclusive with `musicId`.
   */
  songLink?: string;
  /** Optional Apollo catalog audio clip ID (mutually exclusive with `songLink`). */
  musicId?: string;
  /** Optional background music volume (0..1) when using `musicId`. */
  musicVolume?: number;
  /** Optional original video audio volume (0..1) when using `musicId`. */
  originalVolume?: number;
}

export interface CreateStoryResponse {
  id: string;
  mentions?: UserMention[];
  created?: Timestamp;
  isPublic?: boolean;
  [key: string]: unknown;
}

export type LinkAction = "request" | "accept" | "remove";

export interface SetProfileOptions {
  name?: string;
  username?: string;
  birthday?: string;
  avatar?: string;
}

/** POST /me/bio response. @username mentions are parsed by the server. */
export interface SetBioResponse {
  ok: boolean;
  bioMentions: UserMention[];
}

export type PollStateResult =
  | { kind: "not_modified"; etag: string | null }
  | { kind: "updated"; etag: string | null; state: AppState };

export interface CreateEventOptions {
  title: string;
  location: string;
  /** Unix epoch timestamp in seconds (or Date / ISO-8601 string converted to integer epoch seconds). */
  date: number | string | Date;
  /** Event visibility: "public", "friends" (default), or "private". */
  visibility?: EventVisibility;
  latitude?: number;
  longitude?: number;
  /** Base64-encoded JPEG cover photo (optional). */
  photo?: string;
  /** Optional list of friend user UUIDs to invite. */
  invitees?: string[];
  /** Optional client-generated idempotency ID. */
  clientID?: string;
}

export interface CreateEventResponse {
  ok: boolean;
  id: string;
  [key: string]: unknown;
}

export interface RsvpEventOptions {
  eventId: string;
  going: boolean;
  revision?: number;
  invitees?: string[];
}

export interface CancelEventOptions {
  eventId: string;
  revision?: number;
}

export interface EditEventOptions {
  eventId: string;
  /** Current event revision (required by the server to avoid overwriting concurrent changes). */
  revision: number;
  title: string;
  location: string;
  /** Unix epoch timestamp in seconds (or Date / ISO-8601 string). */
  date: number | string | Date;
  /** Event visibility: the server requires "public" or "private" on edit. */
  visibility: "public" | "private";
  latitude?: number;
  longitude?: number;
  /** Optional replacement base64-encoded JPEG cover photo. */
  photo?: string;
  /** Set true to remove the existing cover photo. */
  removePhoto?: boolean;
  /** Optional list of friend user UUIDs to invite. */
  invitees?: string[];
  clientID?: string;
}

/** 1 = upvote (verified). -1 = downvote and 0 = clear vote (inferred, unverified). */
export type NoteVote = 1 | -1 | 0;

/** A short note from the current user or a friend. Notes expire automatically. */
export interface Note {
  id: string;
  owner: string;
  text: string;
  /** Expiration time as a Unix timestamp in seconds (about 24 hours after creation). */
  expires: number;
  score: number;
  /** The current user's vote; 0 when the user has not voted. */
  vote: number;
}

export interface SetNoteResponse {
  note: Note;
}

export interface VoteNoteResponse {
  score: number;
  vote: number;
}

/** POST /me/note { remove: noteId } response. */
export interface DeleteNoteResponse {
  ok: true;
}

export interface StoryMedia {
  /** Raw media bytes. */
  data: Uint8Array;
  /** MIME type without parameters, e.g. image/jpeg or video/mp4. */
  contentType: string;
  /** File extension without a leading dot, e.g. jpg or mp4. */
  extension: string;
}

export interface GetStoryMediaOptions {
  /** Return the still image from GET /stories/{id}, even for a video story. */
  thumbnailOnly?: boolean;
}

/** The id of someone the API sent either as an id or as a profile. */
export function personId(person: string | UserProfile): string {
  return typeof person === "string" ? person : person.id;
}

/** POST /story-reshares — add someone else's story to your story. */
export interface ReshareStoryOptions {
  /** Original story UUID. */
  original: string;
  /** Caption. The server requires the field; omitted captions are sent as an empty string. */
  text?: string;
  /**
   * Audience of the new story. Required by the server ("Choose an original story and an audience.").
   * The iOS app labels this "Same audience" and sends the chosen public flag.
   */
  public: boolean;
  /** Idempotency UUID. Generated when omitted. */
  clientID?: string;
}

/** Live 200 response of POST /story-reshares. Same shape as creating a story. */
export interface ReshareStoryResponse {
  id: string;
  created?: Timestamp;
  isPublic?: boolean;
  mentions?: UserMention[];
  [key: string]: unknown;
}

/** One signed-in session from GET /sessions. Field names come from the build 65 decoder. */
export interface ApolloSession {
  id: string;
  expires?: Timestamp;
  admin?: boolean;
  [key: string]: unknown;
}

/** GET /sessions. Live response for this account had an empty sessions list. */
export interface SessionsResponse {
  currentExpires?: Timestamp;
  sessions: ApolloSession[];
  more?: boolean;
}

/** POST /sessions/end target. Exactly one variant: a specific session, every other session, or every session. */
export type EndSessionsTarget =
  | { id: string; others?: never; all?: never }
  | { id?: never; others: true; all?: never }
  | { id?: never; others?: never; all: true };

/**
 * Build 65 decodes POST /sessions/end as its generic Reply object, in which every field is optional.
 * The app discards the decoded content. Which fields the server actually returns is unverified.
 */
export type EndSessionsResponse = ApiReply & {
  ok?: boolean;
};
