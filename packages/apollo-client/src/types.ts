/**
 * Typed JSON models for Apollo Social (com.asherdipps.Friends.dev v1.0.2).
 * Recovered from Swift Codable field descriptors (SHAPES.md).
 */

export type Timestamp = string | number;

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
  storyCard?: unknown;
  receipts?: unknown;
  needsDelivery?: boolean;
  needsRead?: boolean;
  unsent?: boolean;
  reply?: MessageQuote;
}

export interface GroupDetails {
  creator?: string;
  name?: string;
  revision?: number;
  picture?: string;
  isPublic?: boolean;
}

/** FD#446 / FD#460 */
export interface Room {
  id: string;
  members: Array<string | UserProfile>;
  unread: number;
  messages: Message[];
  canSend: boolean;
  pastGroup?: boolean;
  group?: GroupDetails;
  typing?: string[];
  reminder?: unknown;
  revision?: number;
  pulse?: unknown;
  hasEarlier?: boolean;
  clearedThrough?: number;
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

/** FD#445 / FD#458 */
export interface Story {
  id: string;
  author: string;
  text?: string;
  score?: number;
  vote?: number;
  image?: string;
  public: boolean;
  created: Timestamp;
  viewed: boolean;
  viewCount?: number;
  otherUpvotes?: number;
  poll?: StoryPoll;
  video?: string;
  musicId?: string;
  songLink?: string;
  musicVolume?: number;
  originalVolume?: number;
  mentions?: UserMention[];
  collaborators?: string[];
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
  image?: string;
  visibility?: EventVisibility | string;
  invitees?: Array<string | UserProfile>;
  invited?: boolean;
  latitude?: number;
  longitude?: number;
  revision?: number;
  coverRevision?: number;
}

/** FD#250 / FD#260 */
export interface NotificationItem {
  id: string;
  kind: string;
  actor?: string | UserProfile;
  name?: string;
  created: Timestamp;
  seen: boolean;
  roomID?: string;
  eventID?: string;
  eventTitle?: string;
  seq?: number;
  preview?: string;
  revision?: number;
  opened?: boolean;
  invited?: boolean;
  responseCount?: number;
}

/** FD#257 / FD#263 */
export interface NotificationCursor {
  before?: string | number;
  skip?: number;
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
  chatActivity?: boolean;
  messageControls?: boolean;
  lastAttended?: boolean;
  musicEnabled?: boolean;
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
  photo?: string;
  snap?: boolean;
  gifID?: string;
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
