# Apollo Social — API Wire Shapes & Confidence Matrix

Static analysis of `Friends` (`com.asherdipps.Friends.dev`, v1.0.2 build 17) from `/workspace/unbake2/decompiled/`.
**API Base URL:** `https://friends-mobile-api.asherdipps.chatgpt.site` (from `Info.plist` key `FRIENDS_API`).

---

## Global Transport & Headers

| Item | Value / Behavior | Confidence | Evidence |
|---|---|---|---|
| Base URL | `https://friends-mobile-api.asherdipps.chatgpt.site` | **High** | `Info.plist` `FRIENDS_API` |
| Auth header | `Authorization: Bearer <session_token>` | **High** | `FUN_100551dc4` (L865022) |
| Body content type | `Content-Type: application/json` | **High** | `FUN_100551dc4` (L865050) |
| Polling ETag | Request `If-None-Match: <etag>`, Response `ETag: <etag>`, HTTP `304 Not Modified` | **High** | `FUN_100552af0` (L865357) |
| Active room focus | Request `X-Huddle-Room: <lowercased-room-uuid>` on `GET /state` | **High** | `FUN_100552af0` (L865349) |
| Timeout | `18s` default (`90s` for `.../video` paths) | **High** | `FUN_100551dc4` (`0x4032000000000000` = 18.0, `0x4056800000000000` = 90.0) |
| Error payload | `{ "error": "<message>" }` | **High** | Decoded error struct across API wrappers |
| App Attest / HMAC / Pinning | None | **High** | No `DeviceCheck`, no `SecTrust`, no `HMAC` |

---

## Endpoint Verification Matrix (Phase 1 Read-Only + Auth)

### 1. `POST /challenge`
- **Confidence:** **High**
- **Request body:** `{}`
- **Response:** `ApiReply` containing `{ nonce: string }`
- **Evidence:** `FUN_1005531d4` call at `L900353` (`challenge`), `FD#443`/`FD#457`. Used to obtain a server-issued OIDC `nonce` before Apple/Google sign-in.

### 2. `POST /login`
- **Confidence:** **High**
- **Request body:** Exactly 2 string keys (`_swift_arrayDestroy(..., 2, ...)` at `L873105`):
  ```json
  { "provider": "google", "token": "<id_token_jwt>" }
  ```
  (`provider` is `"google"` or `"apple"`.)
- **Response:** `ApiReply` containing `{ token: string, profile?: UserProfile }` (no refresh token exists in `Tokens` `FD#442`).
- **Live-check caveat:** Whether Apollo's backend strictly checks the `nonce` claim inside Google's `id_token` against `POST /challenge`, and whether it accepts a loopback-issued `id_token` vs. iOS custom-scheme `id_token` (same `aud` = `GOOGLE_CLIENT_ID`).

### 3. `GET /me`
- **Confidence:** **High**
- **Headers:** `Authorization: Bearer <token>`
- **Response:** `UserProfile` (`FD#408` / `FD#431`) — or `{ profile: UserProfile }` if wrapped in `ApiReply` (client tolerates both; `GET /me` at `L872682` / `L873209` validates session and clears Keychain on failure).
- **Fields (`UserProfile`):** `id`, `name`, `username`, `age?`, `birthday?`, `revision?`, `lastSeen?`, `localPicture?`, `canMessage?`.

### 4. `GET /state` (Master Sync / Rooms / Stories / Events)
- **Confidence:** **High**
- **Headers:**
  - `Authorization: Bearer <token>`
  - `If-None-Match: <etag>` (optional; server returns `304 Not Modified` when unchanged)
  - `X-Huddle-Room: <lowercased-room-uuid>` (optional; asks server to include fresh messages/state for that room)
- **Important note on `GET /rooms`, `GET /stories`, `GET /events`:** Static analysis confirms **no standalone `GET /rooms`, `GET /stories`, or `GET /events` endpoints exist in the binary**. The app obtains all three lists from `GET /state` (`.rooms`, `.stories`, `.events`). Accordingly, `listRooms()`, `listStories()`, and `listEvents()` wrap `pollState()` with ETag caching.
- **Response (`AppState`, `FD#444` / `FD#465`):**
  - Core arrays: `friends`, `incoming`, `outgoing`, `blocked`, `stories`, `notes`, `rooms`, `notifications`, `unseenNotifications`, `events`
  - Optional metadata: `blast`, `profilePrivacy`, `role`
  - Feature flags: `canCancelEvents`, `canRetryStories`, `receiptRoutes`, `canReportMessages`, `canReportProfiles`, `canReportEvents`, `storyCards`, `chatVideos`, `groupDetails`, `publicGroups`, `chatActivity`, `messageControls`, `lastAttended`, `musicEnabled`

### 5. `POST /rooms/{roomId}/history`
- **Confidence:** **High** for method, path, and `before` key; **Medium** for optional behavior when `before` is omitted.
- **Correction from earlier plan:** Direct inspection of `FUN_10056289c` (`L876190`–`L876235`) proves this endpoint is **`POST`** (not `GET`), with path `rooms/<lowercased-uuid>/history` and JSON body:
  ```json
  { "before": 123 }
  ```
  where `before` is a `Swift.Int` message sequence number (`seq`).
- **Response (`RoomHistoryResponse`, `FD#447` / `FD#467`):**
  `{ messages: Message[], hasEarlier: boolean, clearedThrough?: number, revision?: number }`.

### 6. `GET /stories/{storyId}/viewers`
- **Confidence:** **High** for path & response shape; **Medium** for HTTP method (`FUN_100552fd0` at `L939007` takes method param; confirmed read-only viewers fetch).
- **Response (`StoryViewersResponse`, `FD#496`–`FD#499`):**
  `{ viewers: Array<{ person: UserProfile, viewedAt: string }> }`.

### 7. `GET /profiles/{userId}`
- **Confidence:** **High**
- **Path:** `profiles/{userId}` (`L561196`, `L575826`)
- **Response (`ProfileDetailResponse`, `FD#324` / `FD#336`):**
  `{ profile: UserProfile, bio?: string, bioMentions?: UserMention[], pins?: Story[], friendCount?: number, stories?: Story[], canMessage?: boolean, profilePrivacy?: ProfilePrivacy }`.

### 8. `POST /find` & `POST /discover`
- **Confidence:** **High** for `POST /find` request (`{ username: string }`, `L495505`) and `POST /discover` response (`FD#311`/`FD#323`: `{ people: DiscoverPerson[], next?: string | null }`); **Medium** for `POST /find` response wrapper (`ApiReply.profile` vs bare `UserProfile`) and `POST /discover` request keys (`{ query?: string, cursor?: string }`).

### 9. `POST /notifications/history`
- **Confidence:** **Medium-High**
- **Request body:** `{ newFirst?: boolean, before?: string | number, skip?: number }` (`FD#257`/`FD#263` `before, skip` + `client_mcp_plan.md`).
- **Response (`NotificationsHistoryResponse`, `FD#258` / `FD#262`):**
  `{ items: NotificationItem[], more: boolean, through?: string | number, cursor?: { before?: string | number, skip?: number } | null }`.
- **`NotificationItem` (`FD#250` / `FD#260`):** `id`, `kind`, `actor`, `name`, `created`, `seen`, `roomID?`, `eventID?`, `eventTitle?`, `seq?`, `preview?`, `revision?`, `opened?`, `invited?`, `responseCount?`.

---

## Medium-Confidence Details That Need a First Live Call to Confirm

1. **`GET /me` envelope:** Whether `GET /me` returns a bare `UserProfile` or `{ profile: UserProfile }` (our client handles both).
2. **`POST /find` response shape:** Whether `POST /find` returns `{ profile: UserProfile }` (via `ApiReply`) or a bare `UserProfile` (our client handles both).
3. **`Room.members` element type:** Swift `FD#446` names the field `members` — could be `string[]` (user IDs) or `UserProfile[]` on the wire; typed as `Array<string | UserProfile>` until confirmed live.
4. **Timestamp encoding:** `created`, `lastSeen`, `viewedAt`, `date` could be ISO-8601 strings or Unix epoch numbers (Swift `JSONDecoder` default vs custom strategy); typed as `string | number` where uncertain.
5. **`POST /rooms/{id}/history` without `before`:** In the app, `/history` is only called when scrolling up for older messages (`before: earliestSeq`); calling it with `{}` or omitting `before` may require a live check.
6. **`POST /notifications/history` exact request keys:** `{ newFirst, before, skip }` — verify whether an empty `{}` returns the first page.
7. **`GET /stories/{id}/viewers` HTTP method:** Verify `GET` vs `POST` on first live call.


---

## Endpoint Verification Matrix (Phase 2 Mutating Tools — Verified Live 2026-12-29)

All Phase 2 endpoints below were recovered from `decompiled_all.c` and verified against `https://friends-mobile-api.asherdipps.chatgpt.site` using `@nib` (`705ef4a7-6fc2-4576-a813-920656ef8f3b`) with `User-Agent: curl/8.4.0` (required to avoid Cloudflare 1010 `browser_signature_banned` on default Python/minimal UAs).

### 10. `POST /rooms` (Create / Open DM or Group Room)
- **Status:** **Verified live (200 OK)**
- **Request body:** `{ "members": ["<userId>", ...] }`
- **Response:** `{ "id": "<room-uuid>" }` (returns `403 {"error":"This chat isn’t available with the current privacy settings."}` if recipient privacy disallows messaging).

### 11. `POST /rooms/{roomId}` (Send Message — `apollo_send_message`)
- **Status:** **Verified live (200 OK)**
- **Path:** `/rooms/<lowercased-room-uuid>`
- **Request body:**
  ```json
  {
    "text": "hello",
    "clientID": "<uuid>",
    "autoRead": true,
    "requestReceipts": true
  }
  ```
  Optional fields from decompile (`L243900`–`L244170`): `photo` (base64), `snap` (base64 JPEG string, view-once; not a boolean), `gifID`, `voice`, `reply`, `mentions`.
- **Response:** `{ "ok": true, "seq": 1608 }`.

### 12. `POST /messages/{seq}/reaction` (React to Message — `apollo_react_message`)
- **Status:** **Verified live (200 OK)**
- **Path:** `/messages/<integer-seq>/reaction`
- **Request body:** `{ "reaction": "👍" }` (or `{ "reaction": "" }` to clear your reaction; omitting `reaction` returns `400 {"error":"Choose a reaction."}`).
- **Response:** `{ "reactions": [{ "emoji": "👍", "count": 1, "mine": true }] }`.

### 13. `POST /messages/{seq}/unsend` (Unsend Message — `apollo_unsend_message`)
- **Status:** **Verified live (200 OK)**
- **Path:** `/messages/<integer-seq>/unsend`
- **Request body:** `{}`
- **Response:** `{ "ok": true, "seq": 1609 }`.

### 14. `POST /stories` (Publish Story — `apollo_create_story`)
- **Status:** **Verified live (200 OK)** for both photo+text and text-only stories.
- **Request body:**
  ```json
  {
    "photo": "<base64-jpeg>",
    "text": "caption",
    "public": false,
    "clientID": "<uuid>"
  }
  ```
  Optional fields from decompile (`L1007180`–`L1007650`): `overlayText`, `notifyTags`, `poll`, `video`.
  `text` is required, also for a photo without words: send `""` then. Without the key the server returns `{"error":"Check text."}` (seen live 2026-12-30).
  Collaboration invitations are sent separately after publishing; see section 34.
  *(Note: `POST /publish/stories` also exists for idempotent retryable uploads and requires `clientID`, returning `400 {"error":"Use a new post identifier."}` if missing.)*
- **Response:** `{ "id": "<story-uuid>", "mentions": [], "created": 1798513754, "isPublic": false }`.

### 15. `POST /stories/{storyId}` (Delete Story — `apollo_delete_story`)
- **Status:** **Verified live (200 OK)**
- **Request body:** `{ "action": "delete" }`
  *(Decompile `L562860`–`L562960` also shows `{ "action": "audience", "public": true|false }` and `{ "action": "pin", "pinned": true|false }` on this same route.)*
- **Response:** `{ "ok": true }`.

### 16. `POST /links` (Friends: Add / Accept / Decline / Cancel — `apollo_add_friend`, `apollo_accept_friend`, `apollo_decline_friend`, `apollo_cancel_friend`)
- **Status:** `"request"` and `"remove"` **Verified live (200 OK)**; `"accept"` action name **Verified live** (`403 {"error":"Request unavailable."}` when no incoming request exists for target user, vs `400 {"error":"Invalid action."}` for `"decline"`, `"cancel"`, `"reject"`).
- **Request body:** `{ "user": "<user-uuid>", "action": "request" | "accept" | "remove" }`
  - `"request"`: send friend request.
  - `"accept"`: accept incoming friend request (end-to-end 200 on an incoming request not triggered in test to avoid touching unrelated accounts).
  - `"remove"`: cancel outgoing request, decline incoming request, or remove an existing friend.
- **Response:** `{ "ok": true }`.

- **Pending requests:** `GET /state` → `incoming` and `outgoing` are arrays of user profiles. Verified live (read-only): each has `id`, `username` and `name`, and no request timestamp. `listFriendRequests` / `apollo_list_friend_requests` return `{ incoming, outgoing }` with `{ userId, username, name, created? }`. For an incoming request, `created` is taken from the profile if present, otherwise from the newest `notifications[]` item with `kind: "request"` and the same actor (Unix seconds). Otherwise it is omitted.

### 17. `PUT /me` (Update Profile / Avatar — `apollo_set_profile`)
- **Status:** **Verified live (200 OK)**
- **Request body:** `{ "name": "nib", "username": "nib", "birthday": "YYYY-MM-DD", "avatar"?: "<base64-jpeg>" }`
- **Response:** `{ "profile": UserProfile }` (successful `avatar` write bumps `profile.revision` to a new UUID string).

### 18. `POST /events` (Create Event — `apollo_create_event`)
- **Status:** **Verified live (200 OK)**
- **Decompile source:** `FUN_1003edfc4` (body builder) + `FUN_1003f1b54` (`POST /events`) + `FD#423` (`EventVisibility`: `friends | public | private`).
- **Request body:**
  ```json
  {
    "title": "[test] nib mcp",
    "location": "Test Spot",
    "date": 1798600679,
    "visibility": "friends",
    "latitude": 51.5074,
    "longitude": -0.1278,
    "photo": "<base64-jpeg>",
    "invitees": ["<user-uuid>"],
    "clientID": "<uuid>"
  }
  ```
  - `date` is integer Unix epoch seconds (`Foundation.Date.timeIntervalSince1970` truncated to `Int`).
  - `visibility` is `"friends"` (client default), `"private"` (invite-only), or `"public"`.
  - `latitude`, `longitude`, `photo`, `invitees`, and `clientID` are optional.
- **Response:** `{ "ok": true, "id": "<event-uuid>" }`. The host is automatically counted as going (`going: 1`, `attendees.length: 1`).
- **Note on reads:** `GET /events/{id}` returns `404 {"error":"Not found."}` (verified live); all event reads come from `GET /state` (`events[]`, where `going` is the integer attendee count).

### 19. `POST /events` (RSVP / Mark Going — `apollo_rsvp_event`)
- **Status:** **Verified live (200 OK)** (both `going: false` and `going: true` confirmed to update `going` count and `attendees` in `GET /state`).
- **Decompile source:** `FUN_1003ea548` (`1003ea734`–`1003ea9c0`).
- **Request body:**
  ```json
  {
    "event": "<event-uuid>",
    "going": true,
    "revision": 0,
    "invitees": ["<user-uuid>"]
  }
  ```
  - `revision` (integer) and `invitees` (optional additional invitees) are optional.
- **Response:** `{ "ok": true }`.

### 20. `POST /events` (Cancel Event — `apollo_cancel_event`)
- **Status:** **Verified live (200 OK)** (confirmed event disappears from `GET /state`).
- **Decompile source:** `FUN_1003f4644` + `1003f3480`.
- **Request body:** `{ "event": "<event-uuid>", "action": "cancel", "revision"?: 0 }`.
- **Response:** `{ "ok": true }`.

### 21. `POST /events` (Edit Event — `editEvent` / `apollo_edit_event`)
- **Status:** **Ported; server validation & 404 path verified live (success shape unverified live to avoid creating public/friends events).**
- **Decompile source:** `FUN_1003edfc4` (`0x1003ee024`–`0x1003ee69c`) + `FUN_1003f15f8`.
- **Client method / MCP tool:** `client.editEvent(options)` / `apollo_edit_event`.
- **Request body:**
  ```json
  {
    "action": "edit",
    "event": "<event-uuid-lowercase>",
    "revision": 0,
    "title": "Updated title",
    "location": "Updated location",
    "date": 1800000000,
    "visibility": "public",
    "latitude": 51.5074,
    "longitude": -0.1278,
    "photo": "<base64-jpeg>",
    "removePhoto": false,
    "invitees": ["<friend-uuid>"],
    "clientID": "<uuid>"
  }
  ```
- **Observed live error responses (bogus-ID probes, 2026-12-30):**
  - Missing `revision` → `400 {"error":"Reopen this event to edit it."}` (so `revision` is **required**, not optional).
  - `visibility: "friends"` → `400 {"error":"Choose Public or Private."}` (edit only accepts `"public"` or `"private"`).
  - Valid fields with nonexistent event UUID → `404 {"error":"Event unavailable."}`.
- **Expected success response:** `{ "ok": true }` (unverified live).

### 22. `POST /stories` — Interactive Poll & Apple Music Song Link Extensions (Phase 4)
- **Decompile sources:**
  - Story body builder: `100636b50`–`1006371cc` (`poll`) + `0x100628678` (`songLink`, `musicId`, `musicVolume`, `originalVolume`).
  - `StoryPoll` Swift struct: `FD#98` (`question, options, x, y, scale, rotation, aspect`).
  - `SongLinks.swift`: `1002a2464` regex `^apple:[a-z]{2}:[1-9][0-9]{0,17}$`, `1002a257c` `https://music.apple.com/`, `1002a41fc` `https://itunes.apple.com/` (`lookup`/`search`), `1002a4338` `https://rss.marketingtools.apple.com/api/v2/`.
- **Poll payload — Verified live (200 OK):**
  ```json
  {
    "text": "Vote!",
    "public": false,
    "clientID": "<uuid>",
    "poll": {
      "question": "Tea or coffee?",
      "options": ["Tea", "Coffee"],
      "x": 0.5,
      "y": 0.5,
      "scale": 1,
      "rotation": 0,
      "aspect": 0.75
    }
  }
  ```
  - `options` must contain **2 to 4** strings (server rejects otherwise with `400 {"error":"Add two to four answers."}`).
  - Placement fields (`x`, `y`, `scale`, `rotation`, `aspect`) are **required** on the wire (omitting them returns `400 {"error":"Check your poll position."}`). `@blahajcoding/apollo-client` defaults them to `x: 0.5, y: 0.5, scale: 1, rotation: 0, aspect: 0.75`.
  - Returned on `GET /state` under `story.poll`.
- **Apple Music song mention — Verified live (200 OK):**
  ```json
  {
    "text": "Now playing",
    "public": false,
    "clientID": "<uuid>",
    "songLink": "apple:us:1468058171"
  }
  ```
  - `songLink` MUST match `^apple:[a-z]{2}:[1-9][0-9]{0,17}$` (raw `https://music.apple.com/...` URLs are rejected with `400 {"error":"Choose one song link or audio clip."}`).
  - `@blahajcoding/apollo-client` parses Apple Music / iTunes song URLs (`/song/<id>` or `/album/...?i=<trackId>`) into `apple:<cc>:<trackId>` automatically, and provides `lookupAppleMusicSong()` (using `https://itunes.apple.com/lookup?id=<id>&country=<cc>&entity=song` with `User-Agent: curl/8.4.0`) for optional track/artist metadata resolution.
  - Returned on `GET /state` under `story.songLink`.
- **Audio clip fields (`musicId`, `musicVolume`, `originalVolume`) — *unverified live*:**
  - Recovered from `0x100628678`; `songLink` and `musicId` are mutually exclusive on the server (`400 {"error":"Choose one song link or audio clip."}`).

### 23. `POST /me/bio` (Phase 5) — Verified live
- **Body:** `{"bio":"..."}`. The key must be `bio`; other keys such as `text` return `{"error":"Check bio."}`.
- **Response:** `{"ok":true,"bioMentions":[...]}`. @username mentions are parsed server-side.
- An empty string `{"bio":""}` clears the bio.
- `PUT /me` silently ignores `bio`. Read the bio back from the top-level `bio` and `bioMentions` fields of `GET /profiles/{userId}`.

## Notes

### 24. `GET /state` — `notes` (`apollo_list_notes`) — Verified live
- **Response field:** top-level `notes` array containing your own note and your friends' notes.
- **Note fields:** `id`, `owner` (user UUID), `text`, `expires`, `score`, and `vote`.
- `expires` is a Unix timestamp in seconds, about 24 hours after creation. `vote` is the current user's vote (0 initially).
- `listNotes()` reuses `GET /state` with ETag caching.

### 25. `POST /me/note` (`apollo_set_note`) — Verified live
- **Body:** `{"text":"..."}` — non-empty, up to 60 characters. To publish a note, send only the `text` key (to delete one, see below); empty or invalid text returns `{"error":"Write a note of up to 60 characters."}`, and extra keys return `{"error":"Check your note."}`.
- **Response:** `{"note":<Note>}`, with the Note shape above.
- Posting when a note already exists returns `{"error":"Your note changed. Reopen it to try again."}`. `setNote()` surfaces this as an error without retrying; delete the existing note first or wait until it expires.
- Notes expire automatically after about 24 hours.

### 26. `POST /notes/{noteId}/vote` (`apollo_vote_note`)
- **Body:** `{"vote":1}` (upvote) — **verified live**.
- **Response:** `{"score":1,"vote":1}` — the updated score and the current user's vote.
- **Inferred, unverified:** `-1` (downvote) and `0` (clear vote). Both are accepted by the SDK and MCP, but only `1` is confirmed.
- Voting on your own note returns `{"error":"That note is no longer available"}`.

### `POST /rooms/{roomId}` (reply to a note — `replyToNote` / `apollo_reply_to_note`) — Verified live
- **Body:** `{ "text": "...", "clientID": "<uuid>", "noteReply": "<note-id>", "requestReceipts": true, "autoRead": false }`.
- Use the direct chat with the note's owner (`notes[].owner` from `GET /state`). Get the note ID from `notes[].id`.
- **Response:** `{ "ok": true, "seq": <seq> }`.
- **Received message:** both `GET /state` (`rooms[].messages[]`) and `POST /rooms/{roomId}/history` contain:
  ```json
  {
    "seq": 3476,
    "text": "[test] note reply from nib",
    "noteReply": { "id": "<note-id>" }
  }
  ```
  Recognize a note reply by the presence of `message.noteReply`. The request value is a string; the received value is an object containing only `id`. The message keeps the text as sent. Look up `noteReply.id` in the current `notes` array to display the original note; no `storyCard` is attached.
- **Verified live (2026-12-30):** one reply from nib to juni's note produced seq 3476, and both reads returned the matching `noteReply.id`.
- **Errors (bogus-ID probes):** a valid note UUID sent to a nonexistent room returns `404 {"error":"Chat unavailable."}`. A malformed or non-string `noteReply` returns `400 {"error":"Choose a note and enter a reply."}`. Empty text returns `400 {"error":"Check text."}`.
- Notes do not use a separate route: `POST /rooms/{roomId}/note` and `POST /notes/{noteId}/reply` return `404 {"error":"Not found."}`. Sending a note-only reply body to `POST /rooms/{roomId}/story` returns `400 {"error":"Choose a note and enter a reply."}`.
- **Unverified:** how the stored marker changes after the note expires or is deleted, and combining a note reply with media.

### `POST /me/note` (delete — `apollo_delete_note`) — Verified live
- **Body:** `{"remove":"<noteId>"}`, where `noteId` is the ID of your own note.
- **Response:** `{"ok":true}`. The note is cleared.

## Story poll results and voting

### 27. `POST /stories/{storyId}/poll` (`apollo_vote_poll`)
- **Body:** `{"choice": <zero-based option index>}`.
- **Expected response (from static analysis):** `{ "closed": boolean, "choice": number, "counts": number[] }`. `closed` indicates whether voting has ended, `choice` is the caller's selected option, and `counts` contains the vote count for each option.
- **Verified live:** Voting on your own story poll returns HTTP 403 `{"error":"You can’t vote in your own poll."}`.

### 28. `GET /stories/{storyId}/poll` — Verified live
- Reads poll results without casting a vote.
- For the poll's author, returns `{ "closed": boolean, "counts": number[] }`.
- Before voting, another user receives `{ "closed": boolean }` without counts or a choice.

### `GET /state` — story polls
- Live check: each observed `stories[].poll` contained only `question`, `options`, `x`, `y`, `scale`, `rotation`, and `aspect`. No separate `results` or `selected` fields were observed on story objects.
- `listStories()` and `apollo_list_stories` preserve any additional poll or story fields returned by the API. `StoryPoll` includes optional `closed`, `choice`, and `counts`.
- `apollo_list_stories` with `includePollResults: true` fetches `GET /stories/{storyId}/poll` for each poll and merges the result into `story.poll`. Individual failures are listed in `pollResultsErrors`.

## Story media

### 29. `GET /stories/{storyId}` and `GET /stories/{storyId}/video` (`apollo_get_story_media`) — Verified live
- Both require `Authorization: Bearer <session_token>` and return raw binary media, not JSON.
- `GET /stories/{storyId}` for a photo story returns `200 image/jpeg`.
- For a video story (`video: 1`), `GET /stories/{storyId}` returns a still image (`200 image/jpeg`). `GET /stories/{storyId}/video` returns the video (`200 video/mp4`).
- `getStoryMedia()` looks up the story in `GET /state` and automatically selects the video endpoint when the story has a video. With `thumbnailOnly: true`, or when the story is not in the returned state, it uses `GET /stories/{storyId}`.
- The SDK returns bytes, content type, and a file extension. Error responses are decoded as the usual `{ "error": "..." }`.
- The MCP tool returns inline base64: `image` content for images and an embedded binary `resource` for videos, preceded by text metadata (`storyId`, `contentType`, `extension`, `size`).

## Live response shapes (observed 2026-12-30)

Seen in real `GET /state` and `POST /notifications/history` replies. They differ from the Swift field descriptors, which the first version of these types followed.

- **Booleans are mixed.** `stories[].public`, `stories[].viewed`, `events[].invited`, `notifications[].seen` and `notifications[].opened` arrive as `0`/`1`. `rooms[].unread` and the feature flags arrive as `true`/`false`. Test for truthiness.
- **`rooms[].unread` is a boolean**, not a count.
- **`stories[].author` is a profile object** (`id`, `name`, `username`, `revision`, `canMessage`, optional `verified`, `age`, `lastSeen`). `collaborators` can also contain profile objects. `personId()` returns the id for either form.
- **`stories[].embed`** is the original story inside a reshare: `id`, `expires`, `author` (profile), `image` (0/1), `video` (0/1), `text`.
- **`events[].image` is a `0`/`1` flag.** The cover is at `GET /events/{eventId}/photo` (`200 image/jpeg`). `GET /events/{eventId}`, `/cover` and `/image` return 404.
- **Chat photos** are at `GET /messages/{seq}/photo` (`200 image/jpeg`). `GET /messages/{seq}` and `/image` return 404. Both photo routes need the bearer token. The SDK has no helper for them yet.
- **`notifications[].kind`** values seen: `rsvp`, `request`, `accepted`, `message`. There may be others. `id` is a number. `actor` is a user id, with the person's name and photo revision in `name` and `revision`; for some `rsvp` items all three are null.
- **`cursor.skip` is a list**, not a number. It was empty on the first page, so the type of its items is unknown, and sending a non-empty one back has not been tested live.
- **`chatActivity` is an object** (`typing`, `receipts`), not a boolean.
- **New fields:** `verified` on profiles, `mutualCount` on discovery results, and the `/state` flags `accountVerified`, `chatPins`, `collaborationInvites`, `conversationSettings`, `messageEditing` and `storyReshares`.

## Privacy and chat settings

### 30. `POST /me/privacy` (`apollo_set_privacy`) — Verified live
- **Body:** the full object `{"age":"everyone","bio":"everyone","friendCount":"everyone","messages":"friends"}`. A partial body returns HTTP 400 `{"error":"Check the profile privacy settings."}`.
- **Response:** `{"profilePrivacy":{ "age", "bio", "friendCount", "messages" }}`.
- Current values: `GET /state` → `profilePrivacy`.
- All four fields (`age`, `bio`, `friendCount`, `messages`) were verified with `everyone`, `friends`, and `nobody`. `nobody` means only you can see the field, or, for `messages`, no one can message you. Other tested values, including `me`, `private`, and `only_me`, were rejected.
- `setPrivacy()` reads the current state, merges the requested changes, and sends the complete object.

### 31. `POST /me/chat` (`apollo_set_chat_preferences`) — Verified live
- **Body:** `{"typing":true,"receipts":true}` (booleans). An empty body returns `{"error":"Check your chat preferences."}`.
- **Response:** `{"chatActivity":{"typing":true,"receipts":true}}`.
- Current values: `GET /state` → `chatActivity`.
- `setChatPreferences()` merges partial changes into the current values before sending both fields.

### 32. `POST /me/blasts` (`apollo_set_blasts_muted`) — Verified live
- **Body:** `{"muted":true}` or `{"muted":false}`.
- **Response:** `{"muted":true}` or `{"muted":false}`.
- Current value: `GET /state` → `blast.muted`.

`apollo_get_privacy` reads all of these from `GET /state` and returns `profilePrivacy`, `chatActivity`, and `blastsMuted`.

## Story collaborations and sending stories

All requests below are `POST` with a JSON body. `{storyId}` is the story UUID; the SDK lowercases story and user IDs. Listing also uses `POST`: `GET /stories/{storyId}/recipients` returned HTTP 404 `{"error":"Not found."}`.

`GET /state` → `collaborationInvites: true` is a feature flag, not a list of invitations.

**Creating a story does not invite collaborators.** A live `POST /stories` request containing `"collaborators": ["<user-id>"]` returned 200 and created the story, but no collaborator appeared on it. Create the story first, then use the invitation request below.

### 33. `POST /stories/{storyId}/recipients` — list collaboration invitees (`apollo_get_story_collaborators`) — Verified live
- **Request:** `{"mode":"invite"}`
- **Response:** 200
  ```json
  {
    "recipients": ["<eligible-user-id>", "<another-user-id>"],
    "sent": [],
    "remaining": 10,
    "isPublic": false
  }
  ```
  `recipients` contains eligible user IDs (strings, not profile objects). `sent` contains user IDs with collaboration invitations. `remaining` is the number of invitations left; Apollo allows 10 per story.
- `isPublic: false` means friends only. It is not an author-only audience.

### 34. `POST /stories/{storyId}/share` — invite collaborators (`apollo_invite_story_collaborators`) — Verified live
- **Request:**
  ```json
  { "mode": "invite", "recipients": ["<user-id>"] }
  ```
- **Response:** 200
  ```json
  { "recipients": ["<user-id>"], "sent": ["<user-id>"], "remaining": 9, "isPublic": false }
  ```
  In this response, `recipients` contained the users named in the request.
- The invitation is sent as a chat message. While the invitation is pending, the author's story in `GET /state` does not gain a `collaborators` entry. Accepted collaborators appear in `stories[].collaborators` as profile objects, for example `{"id":"<user-id>","name":"...","username":"...","revision":"..."}`.
- Both sides can find invitations in `GET /state` → `rooms[].messages[]`, or through `POST /rooms/{roomId}/history`.

Sender's view (verified live):
```json
{
  "seq": 2893,
  "text": "Invited you to collaborate on a story",
  "created": 1798596842,
  "storyCard": { "kind": "tag", "id": "<story-id>", "status": "sent", "audience": "friends", "expires": 1798683241 },
  "sender": "<author-id>",
  "image": false,
  "sent": true,
  "mentions": []
}
```

Invitee's view (verified live by reading an invitation received by @nib):
```json
{
  "seq": 2892,
  "text": "Invited you to collaborate on a story",
  "created": 1798596827,
  "storyCard": { "kind": "tag", "id": "<story-id>", "status": "pending", "audience": "public", "expires": 1798682094 },
  "sender": "<author-id>",
  "image": false,
  "sent": false,
  "mentions": []
}
```
The invitee also receives a notification with `kind: "message"`, the `roomID` and `seq` of that message, and `preview: "Invited you to collaborate on a story"`. No separate collaboration-invitation list was found in `GET /state`.

### 35. `POST /stories/{storyId}/response` — revoke, accept, or hide a collaboration
| Sender | SDK | Request | Response | Status |
|---|---|---|---|---|
| Story author | `removeStoryCollaborator(storyId, userId)` | `{"action":"revoke","person":"<user-id>"}` | `{"status":"revoked"}` | Verified live for a pending invitation. The app uses the same action to remove an accepted collaborator; removing an accepted collaborator is **not verified live**. |
| Invitee | `acceptStoryCollaboration(storyId)` | `{"action":"join"}` | Not observed live. The app then marks the card `"listed"`. | **Not verified live**; request taken from app analysis. |
| Invitee | `hideStoryCollaboration(storyId)` | `{"action":"hide"}` | Not observed live. The app then marks the card `"hidden"`. | **Not verified live**; request taken from app analysis. |

- After a successful revoke, the user was no longer in `sent` when listing with `{"mode":"invite"}`.
- The app sends `join` for "Show on my profile" and `hide` for "Remove from profile" when the collaborative story is listed. No separate decline or leave action was found. It is unknown whether `hide` dismisses a pending invitation, so the SDK does not expose a decline method.
- Use `message.storyCard.id` as `storyId` when responding to an invitation.

#### Deleted stories and unavailable invitations
Observed live on 2026-12-30:
- **Deleting a story does not remove its collaboration invitation messages from chat, and neither does revoking an invitation.** The chat message keeps its text, but its `storyCard` becomes `{"kind":"tag"}` after the story is deleted. The recipient then sees "Story unavailable".
- The affected test stories were created with `public: false`, and the invitation's `storyCard.audience` was `"friends"`. The recipient was a friend of the author and was listed as eligible. The unavailable cards observed here therefore came from messages left behind after the stories were deleted. Separately, Apollo describes eligible recipients as "Only friends who can see the original story and accept messages are listed."
- After deletion, `POST /stories/{storyId}/recipients` returns HTTP 404 `{"error":"This story is no longer available."}`.
- To clean up: revoke each invitation first with `{"action":"revoke","person":"<user-id>"}`, unsend each corresponding chat message with `POST /messages/{seq}/unsend` and body `{}` (`unsendMessage(seq)`), then delete the story. Unsending leaves a tombstone message with `text: "Message unsent"`, `unsent: true`, and no `storyCard`.

### 36. `POST /stories/{storyId}/recipients` — list sharing recipients (`apollo_get_story_share_recipients`) — Verified live
- **Request:** `{"mode":"share"}`
- **Response:** 200
  ```json
  { "recipients": ["<eligible-user-id>", "<another-user-id>"], "sent": [], "isPublic": false }
  ```
  Unlike invite mode, share mode has **no** `remaining` field. `sent` lists friends the story has already been sent to, independently of collaboration invitations.

### 37. `POST /stories/{storyId}/share` — send a story to friends (`apollo_send_story`) — Verified live
- **Request:**
  ```json
  { "mode": "share", "recipients": ["<user-id>"] }
  ```
- **Response:** 200
  ```json
  { "recipients": ["<user-id>"], "sent": ["<user-id>"], "isPublic": false }
  ```
- Sends a chat message to each recipient:
  ```json
  {
    "seq": 2902,
    "text": "Shared a story",
    "created": 1798597001,
    "storyCard": { "kind": "share", "id": "<story-id>", "status": "sent", "audience": "friends", "expires": 1798683401 },
    "sender": "<author-id>",
    "image": false,
    "sent": true,
    "mentions": []
  }
  ```
- Sharing does not create a collaboration invitation and does not change the story's audience. Both modes of this endpoint accept the fields `mode` and `recipients`; `"invite"` and `"share"` are values of `mode`, not separate body keys.
- To remove a delivered share, unsend its chat message with `unsendMessage(seq)`.

## Groups

Group chats are `rooms[]` entries that include a `group` object. `members` contains the other members, not the signed-in user. Observed live on @nib: a group created by @juni had members @juni and @emb, and

```json
"group": { "creator": "<user-id>", "name": null, "revision": 0, "picture": 0, "isPublic": false }
```

`name: null` means no custom name. `picture: 0` means no custom photo. `GET /state` flags `groupDetails`, `publicGroups`, `chatPins`, and `conversationSettings` were `true`. They are feature flags, not lists.

A group needs two other members. `POST /rooms` with one member returns the existing direct chat. Live, `{ "members": ["<juni>"] }` returned the existing DM id. `{ "members": [] }` returned 403 `{"error":"Choose accepted friends."}`. Including yourself, `{ "members": ["<nib>", "<juni>"] }`, returned the same 403. No test group was created, because the only approved other person was @juni. Success responses below are therefore **unverified live** unless stated otherwise.

### 38. `POST /rooms` — create a group (`apollo_create_group`)
- **Request:** `{ "members": ["<user-id>", "<user-id>"] }` with at least two accepted friends. The app does not send a name or photo at creation.
- **Response:** `{ "id": "<room-uuid>" }` is the known room-creation response. Whether a newly created group returns extra fields is unverified.
- **Verified live:** one member returns the existing DM; empty members and including yourself return 403 `{"error":"Choose accepted friends."}`.

### 39. `POST /groups/preview` (`apollo_preview_group_invite`) — errors verified live
- **Request:** `{ "code": "<invitation-uuid>" }`
- **Response shape from the app:** `{ "name": string | null, "count": number, "member": boolean }`. Success was not observed live.
- **Errors verified live:** missing or malformed code → 400 `{"error":"Check the invitation link."}`. Unknown UUID → 404 `{"error":"This invitation is unavailable or the group is full."}`. `GET /groups/preview` → 404 `{"error":"Not found."}`.

### 40. `POST /groups/join` (`apollo_join_group_invite`) — errors verified live
- **Request:** `{ "code": "<invitation-uuid>" }`
- **Response:** unverified. The room id is expected, but was not observed.
- **Errors verified live:** same as preview. Missing or malformed code → 400 `{"error":"Check the invitation link."}`. Unknown UUID → 404 `{"error":"This invitation is unavailable or the group is full."}`.

### Invitation links
The app parser accepts:
- an `https` URL whose fragment, the part after `#`, is a UUID. If the fragment is missing, the app says "Paste the full Apollo group link, including the part after #."
- `friends://group/<uuid>`, where the path is `/` plus a UUID.

The exact https host is not a literal in the parser; it is compared with the app's configured host. `parseGroupInviteCode()` accepts a bare UUID, an https URL with a UUID fragment, and `friends://group/<uuid>`. It does not check the https host.

### 41. `GET /rooms/{roomId}/invite` (`apollo_get_group_invite_link`) — error verified live
- **Method:** GET. The app builds `rooms/{id}/invite`. `POST /rooms/{roomId}/invite` returned 404 `{"error":"Not found."}`.
- **Success response:** unverified. The app treats the invitation as a UUID `code`.
- **Errors verified live:** unavailable link, a direct chat, a missing room, and a private group → 404 `{"error":"Link unavailable."}`.

### 42. `POST /rooms/{roomId}/access` (`apollo_set_group_access`) — error verified live
- **Request:** `{ "mode": "open" | "close" | "replace", "revision": <group.revision> }`
- `open` makes the group public, `close` makes it private, `replace` resets the invite link. These meanings come from the app's GroupAction cases and UI text: "Make group public", "Make group private", "Reset invite link", and "The old link will stop working immediately. Members can share the new one."
- **Response:** unverified.
- **Error verified live** on a missing room: 409 `{"error":"Only the creator can change an available group. Reopen it and try again."}`.

### 43. `POST /rooms/{roomId}/details` (`apollo_update_group_details`) — error verified live
- **Request:** `{ "name": "<name>", "revision": <group.revision>, "photo"?: "<base64>", "removePhoto"?: true }`
- `photo` is base64. `removePhoto: true` clears the custom photo. An empty name shows member names. The app says "Use 50 characters or fewer."
- **Response:** unverified.
- **Error verified live** on a missing room: 403 `{"error":"Only the group creator can edit this group."}`.

### 44. `POST /rooms/{roomId}/add` (`apollo_add_group_member`) — error verified live
- **Request:** `{ "friend": "<user-id>" }`
- The app adds one friend at a time. UI: "You can only add friends to an open public group."
- **Response:** unverified.
- **Error verified live** on a missing room: 404 `{"error":"That friend can’t join this group."}`
- No remove-member route was found. Members leave themselves.

### 45. `POST /rooms/{roomId}/leave` (`apollo_leave_group`) — error verified live
- **Request:** the SDK sends `{}`. Whether the app sends a body is unverified.
- **Response:** unverified.
- **Error verified live** on a missing room: 404 `{"error":"Group unavailable."}`

### 46. `GET /rooms/{roomId}/photo` (`apollo_get_group_photo`) — error verified live
- **Method:** GET.
- **Success:** image bytes. Unverified live.
- **Error verified live:** 404 `{"error":"Group photo unavailable."}`

### Public groups, pins, and mute
- There is no public-group list endpoint. `GET /groups`, `GET /groups/public`, and `GET /public-groups` returned 404 `{"error":"Not found."}`. Public groups are opened from an invitation link.
- No route was found for removing another member. Pinning and muting chats are covered under Conversation controls. `reminder` exists on rooms and is used with `{ "action": "read", "through": ..., "reminder"?: ... }`; that is not group-specific and was not added.


## Conversation controls (added 2026-12-30)

These routes are newer than the decompiled iOS build (1.0.2 build 17). That binary contains no `/pin`, `/notifications` (room mute), or pin/mute request strings. The routes were found by probing the live API with a nonexistent room ID, then confirmed on the nib↔juni direct chat where noted. `GET /state` flags `chatPins` and `conversationSettings` were `true`.

Room fields in `GET /state`:
- `rooms[].pinPriority` (number): present only while the chat is pinned. Observed `7` right after pinning, equal to that room's `revision`.
- `rooms[].mutedUntil` (number): `-1` means muted until turned back on; a positive value is Unix seconds when the mute ends. Absent when not muted. `0` is returned by an unmute response but is not stored on the room.
- `rooms[].reminder` (string): the `marker` UUID from mark-unread, present while a manual unread mark is active.
- `rooms[].unread` (boolean).
- `clearedThrough` appears on `POST /rooms/{roomId}/history`, not on the room in `GET /state`.

### 47. `POST /rooms/{roomId}/pin` (`apollo_pin_chat`, `apollo_unpin_chat`) — verified live
- **Body:** `{ "pinned": true }` to pin, `{ "pinned": false }` to unpin. A missing or non-boolean `pinned` returns 400 `{ "error": "Choose Pin or Unpin." }`.
- **Response:** `{ "pins": [{ "room": "<room-id>", "priority": 7 }] }` after pinning, `{ "pins": [] }` after unpinning. `pins` is the full list of pinned rooms.
- **Errors:** nonexistent room returns 404 `{ "error": "Chat unavailable." }`.

### 48. `POST /rooms/{roomId}/notifications` (`apollo_mute_chat`, `apollo_unmute_chat`) — verified live
- **Body:** `{ "until": <integer> }`. `-1` mutes until unmuted. `0` unmutes. A positive Unix time in **seconds** ends the mute then. Milliseconds, numeric strings, `null`, and values below `-1` return 400 `{ "error": "Choose a mute duration." }`.
- **Response:** `{ "ok": true, "mutedUntil": <until> }`, echoing the value sent (`-1`, `0`, or the timestamp).
- `POST /rooms/{roomId}/mute` returns 404 `{ "error": "Not found." }`.

### 49. `POST /rooms/{roomId}/unread` (`apollo_mark_chat_unread`) — verified live
- **Body:** `{ "through": <seq>, "marker": "<UUID>" }`. `through` must be the seq of a message still visible in the room. `marker` must be a UUID; the app generates one with `UUID()` and the uppercase `uuidString`. Missing `through`, missing `marker`, an empty marker, a non-UUID marker, or a seq that is not visible returns 400 `{ "error": "Choose a visible message." }`.
- **Response:** `{ "ok": true }`.
- **Effect:** `rooms[].unread` becomes `true` and `rooms[].reminder` becomes the marker.
- The decompiled app builds this request in `FUN_1001e4358`, with body keys `through` and `marker`.

### 50. `POST /rooms/{roomId}` with `action: "read"` (`apollo_mark_chat_read`) — verified live
- **Body:** `{ "action": "read", "through": <seq> }`, optionally with `"reminder": "<rooms[].reminder>"`.
- **Response:** `{ "ok": true }`.
- **Effect:** without `reminder`, the call does not clear a manual unread mark: `unread` and `reminder` stayed as they were. With the matching `reminder`, the manual mark is cleared, `reminder` disappears, and `unread` becomes `false`. A null or empty `reminder` does not clear it.
- The decompiled app builds `{ "action": "read", "through": <int>, "reminder"?: <string> }` in `FUN_100181c6c` and sends it to `rooms/{id}`.
- This is separate from read receipts (`POST /rooms/{roomId}/viewed`).

### 51. `POST /rooms/{roomId}` with `action: "clear"` (`apollo_clear_chat`) — success verified live unintentionally
- **Body:** `{ "action": "clear" }`, or `{ "action": "clear", "through": <seq> }`. The decompiled app always sends `through` (`FUN_10051f534` builds `{ "action": <string>, "through": <int>, "reminder"?: <string> }`).
- **Response:** `{ "ok": true }`.
- **Effect observed:** `{ "action": "clear" }` with no `through`, sent to the nib↔juni direct chat by mistake, cleared every visible message for nib. Afterwards `GET /state` showed that room with `messages: []`, and `POST /rooms/{roomId}/history` returned `{ "messages": [], "hasEarlier": false, "clearedThrough": 2949, "revision": 7 }`. The app describes this as clearing past messages for you only. It is not reversible through any route found.
- A nonexistent room returns 404 `{ "error": "Chat unavailable." }`.

### 52. `POST /blocks` (`apollo_block_user`, `apollo_unblock_user`) — errors verified live, success unverified
- **Body:** `{ "user": "<user-id>", "blocked": true }` to block, `{ "user": "<user-id>", "blocked": false }` to unblock. Built in `FUN_10017ad70`.
- Missing `blocked` returns 400 `{ "error": "Check block selection." }`. A non-boolean `blocked` returns the same. An unknown or malformed user returns 404 `{ "error": "User unavailable." }`. `GET /blocks` returns 404 `{ "error": "Not found." }`.
- **Success response:** unverified. Blocking was not tested live.
- Blocked users are listed in `GET /state` → `blocked` (`apollo_list_blocked_users`).
- The app says blocking "removes the friendship and hides shared chats and stories. You can unblock in Settings."

No archive or hide-conversation route was found: `POST /rooms/{roomId}/archive` and `POST /rooms/{roomId}/hide` return 404 `{ "error": "Not found." }`.

## Story replies, message editing, typing, and story detail (added 2026-12-30)

Source: a mitmproxy capture of the iOS app (Apollo/53) supplied by Venus, plus live checks from nib. Authorization and cookie headers in the capture were redacted and are not recorded here.

The capture contains 26 requests and 7 distinct endpoints:

| Count | Method | Path | Status | Request | Response |
|---|---|---|---|---|---|
| 4 | GET | `/state` | 200 | none. Headers include `X-Huddle-Room`, `x-apollo-story-window: 1`, `x-huddle-timeline: 1` | state object |
| 13 | GET | `/rooms/{roomId}/activity` | 200 | none | `{ latest, typing, revision, pulse, seq, statuses }` |
| 2 | POST | `/rooms/{roomId}/story` | 200 | `{ text, clientID, storyReply, requestReceipts: true, autoRead: false }` | `{ ok: true, seq }` |
| 3 | POST | `/rooms/{roomId}/typing` | 200 | `{ active, nonce, after? }` | `{ ok: true }` |
| 1 | POST | `/stories/{storyId}/detail` | 200 | `{ message: <seq> }` | `{ story: { id, author, text, public, created, score, vote, viewed, image, video, viewCount, otherUpvotes, mentions } }` |
| 1 | POST | `/stories/{storyId}/view` | 200 | `{}` | `{ ok: true, viewCount }` |
| 2 | GET | `/stories/{storyId}` | 404 | none | `{ "error": "Image unavailable." }` (a text story) |

`conversationSettings` is a `/state` feature flag. The captured rooms have no settings fields beyond those already covered by pin, mute, mark unread, read, clear, and block (`pinPriority`, `mutedUntil`, `reminder`, `unread`). No additional conversation-settings route appears in the capture.

### 53. `POST /rooms/{roomId}/story` (`apollo_reply_to_story`) — verified live
- **Body:** `{ "text": "...", "clientID": "<uuid>", "storyReply": "<story-id>", "requestReceipts": true, "autoRead": false }`.
- **Response:** `{ "ok": true, "seq": <seq> }`.
- The decompiled app builds the `/story` suffix and the `storyReply` key in two places (`0x100185388`, `0x100187b18`).
- The resulting chat message has `storyCard: { "kind": "reply", "id": "<story-id>", "audience": "public", "expires": <unix> }`. The reply text is the message text, not a "Replying to your story:" prefix.
- Live: nib replied to juni story `fb1b5dcf-1993-4371-8c26-82f33ee8ceee` in room `8f292cf6-05da-4d13-9ec4-931b2472253d`. Response `{ "ok": true, "seq": 3061 }`, and the message carried `storyCard.kind = "reply"`.
- A nonexistent room returns 404 `{ "error": "Chat unavailable." }`. An empty body returns 400 `{ "error": "Choose a story and enter a reply." }`.
- `POST /stories/{id}/response` is the collaboration accept/decline route, not a story reply.

### 54. `POST /messages/{seq}/edit` (`apollo_edit_message`) — verified live
- **Body:** `{ "clientID": "<uuid>", "revision": 0, "text": "<new text>" }`. `clientID` is a fresh UUID for each edit; reuse it with the same revision to retry an edit.
- **Response:** `{ "ok": true, "seq": 3062, "revision": 1, "replayed": false }`.
- `revision` is the message's current edit revision. An unedited message is `0`.
- Both `GET /state` and `POST /rooms/{roomId}/history` expose the message's edit revision as `editCount` after it has been edited. Unedited messages have no `editCount`. Messages do not have a `revision` field; the `revision` on the room and on the history response counts changes to the whole room.
- If the caller omits `revision`, the SDK reads `editCount` from `/state`, then from room history with `{ "before": <seq + 1> }` if the message is not in `/state`. If neither exposes it, the SDK sends `0`.
- Sending only `{ "text": ... }` returns 400 `{ "error": "Check the edit request." }`. A nonexistent message returns 404 `{ "error": "Message unavailable." }`.
- Live: nib edited its own message seq 3062 in the nib↔juni DM from `[test] edit me` to `[test] edited by nib`, using the automatically chosen revision `0`. The server returned 200 `{ "ok": true, "seq": 3062, "revision": 1, "replayed": false }`, and room history then showed the new text and `editCount: 1`. This matches the iOS request captured for another message.

### 55. `GET /rooms/{roomId}/activity` (`apollo_get_chat_activity`) — verified live
- **Response:** `{ "latest": 3062, "typing": {}, "revision": 7, "pulse": 1, "seq": 3062, "statuses": { "<user-id>": 0 } }`.

### 56. `POST /rooms/{roomId}/typing` (`apollo_set_typing`) — captured, not sent live by us
- **Body:** `{ "active": true, "nonce": "<client nonce>", "after": <seq> }` to start, `{ "active": false, "nonce": "<same nonce>" }` to stop.
- **Response:** `{ "ok": true }`.

### 57. `POST /stories/{storyId}/detail` (`apollo_get_story_detail`) — verified live
- **Body:** `{}` or `{ "message": <seq> }` when opened from a chat story card.
- **Response:** `{ "story": { ... } }`. Works for text stories.

### 58. `POST /stories/{storyId}/view` (`apollo_mark_story_viewed`) — captured, not sent live by us
- **Body:** `{}`.
- **Response:** `{ "ok": true, "viewCount": 30 }`.

## Voice messages

### 59. `GET /messages/{seq}/voice` (`apollo_get_voice_message`) — verified live
- **Response:** binary `audio/mp4`: an M4A file containing AAC-LC, mono, 24 kHz audio, normally about 48 kb/s.
- An unknown sequence number returns 404 with a JSON error.
- Voice messages in `GET /state` and `POST /rooms/{roomId}/history` have `voiceDuration` (seconds, floating point) and empty `text`. Example: juni's message seq 3176 has `voiceDuration` of approximately 6.57.
- The MCP tool returns the audio inline and looks up `voiceDuration` from `/state` or room history. If the message is not found there, it reads the duration from the audio container. Optional `transcribe: true` uses local faster-whisper on the MCP server; transcription is not an Apollo API call.

### 60. `POST /rooms/{roomId}` with `voice` (`apollo_send_voice_message`) — verified live
- **Body:** `{ "autoRead": false, "voice": "<base64 M4A>", "text": "", "clientID": "<uuid>", "requestReceipts": true }`.
- `voice` is standard base64 of the audio file, without a data-URL prefix. No `voiceDuration` is sent.
- **Response:** `{ "ok": true, "seq": <seq> }`.
- The iOS app records AAC, 24 kHz, mono, at 48,000 bits/s, and stops after 60 seconds ("Record up to 60 seconds."). No voice-specific byte limit was found in the decompiled app.
- SDK limits: audio must begin with an MP4/M4A `ftyp` box, be at most 2 MiB (an SDK limit), and be no longer than 60 seconds, with 0.5 seconds allowed for encoder padding.
- If ffmpeg is available on the MCP server, `apollo_send_voice_message` converts other audio formats to the iOS format.
- Live: nib sent a 3-second voice note to the nib↔juni DM, returned as `{ "ok": true, "seq": 3179 }`. History showed `voiceDuration: 3` and empty `text`, and the downloaded audio was byte-identical to the upload.

#### Recording format for Android
Create the output file, then configure `MediaRecorder` before calling `prepare()` and `start()`:

```kotlin
recorder.apply {
    setAudioSource(MediaRecorder.AudioSource.MIC)
    setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
    setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
    setAudioSamplingRate(24000)
    setAudioChannels(1)
    setAudioEncodingBitRate(48000)
    setMaxDuration(60000)
    setOutputFile(outputFile.absolutePath)
    prepare()
}
```

Encode the finished file with `Base64.encodeToString(bytes, Base64.NO_WRAP)` and send it as `voice`. Stop and release the recorder before reading the file.

Equivalent ffmpeg command:

```sh
ffmpeg -i input.wav -vn -c:a aac -profile:a aac_low -ac 1 -ar 24000 -b:a 48k -brand "M4A " -movflags +faststart -f ipod voice.m4a
```

## Chat videos and video stories

### `POST /rooms/{roomId}/video` (`sendVideoMessage`, `apollo_send_video_message`)

The chat send route is `POST /rooms/{roomId}` plus the suffix `/video`. The body is JSON, not multipart and not a raw file:

```json
{
  "video": "<base64 finalized H.264 MP4>",
  "photo": "<base64 JPEG preview>",
  "text": "",
  "clientID": "<uuid>",
  "autoRead": false,
  "requestReceipts": true
}
```

- `video` is the base64 of the prepared movie. The iOS app reads `StoryMovieFile` and base64-encodes it (`FUN_1002153b0`).
- `photo` is the JPEG preview. The server requires both. On the bogus room `00000000-0000-4000-8000-000000000000`, a body without them returns HTTP 400 `{"error":"Include a video and its preview."}`. An invalid preview returns HTTP 400 `{"error":"Choose a valid JPEG photo."}`. The same video and preview on `POST /rooms/{roomId}` (no `/video`) still returns `Include a video and its preview.`
- The app prepares chat video with `AVAssetExportSession` presets `1280x720`, `960x540`, `640x480`, then `LowQuality`, output type `AVFileTypeMPEG4`. The server rejects anything that is not a finalized H.264 MP4: HEVC and fragmented MP4 both return HTTP 400 `{"error":"Choose a finalized H.264 MP4 video."}`.
- Duration: HTTP 400 `{"error":"Send a video up to 60 seconds."}` for a 61-second clip. The app string is "Trim the video to a minute or less before sending."
- Size: the app rejects a prepared file of 8,000,001 bytes or more. The server returns HTTP 413 `{"error":"Send a video up to 8 MB."}` for an 8,991,987-byte file. A 7,613,212-byte file passed validation and then failed only because the room does not exist (HTTP 403 `{"error":"This conversation is unavailable."}`).
- `text` is accepted as a caption. A caption on the bogus room reached the missing-conversation error rather than a validation error.
- View-once is not supported for chat video. `snap` is a separate base64 attachment (view-once photo). Sending `snap` with a video returns HTTP 400 `{"error":"Choose one attachment per message."}`. `viewOnce: true` was not rejected by validation on the bogus room, but no send key named `viewOnce` was found, so the SDK rejects `viewOnce: true` instead of sending it.
- No separate thumbnail field name is used. The preview is `photo`.
- Verified live: nib sent one 3-second H.264/AAC clip to the nib↔juni DM. Response `{ "ok": true, "seq": 3197 }`. History showed `videoDuration: 3`, `text: "[test] video from nib"`, and `image: true`. `GET /messages/3197/video` returned `video/mp4`, byte-identical to the upload, duration 3 seconds.

### `GET /messages/{seq}/video` (`getVideoMessage`, `apollo_get_video_message`)

Returns the chat video as `video/mp4`. The HTTP helper uses a 90 second timeout for paths ending in `/video`. `GET /messages/0/video` returns HTTP 404 `{"error":"Video unavailable."}`. History messages include `videoDuration`.

### Video stories (`createStory` with `video`)

`createStory` previously sent photo and text only. The story body builder writes `photo` and, when present, `video`, both base64, into the JSON upload (`FUN_100637b14`). Publishing uses `POST /stories`, or `POST /publish/stories` for the background upload. Both expect JSON.

```json
{
  "video": "<base64 finalized H.264 MP4>",
  "photo": "<base64 JPEG preview>",
  "text": "",
  "public": false,
  "clientID": "<uuid>"
}
```

Error-path checks used `POST /publish/stories` with a non-UUID `clientID`, which the server rejects with HTTP 400 `{"error":"Invalid story ID."}` before creating a story, and with an empty `clientID`, which returns `{"error":"Use a new post identifier."}`:

- Video without a preview: `{"error":"Choose a JPEG preview for your video."}`.
- Invalid video bytes: `{"error":"Choose a valid video."}`.
- HEVC or fragmented MP4: `{"error":"Choose a finalized H.264 MP4 video."}`.
- 61-second video: `{"error":"Stories can have up to 10 seconds of video."}`.
- A 6,278,688-byte video: HTTP 413 `{"error":"Choose a video up to 5 MB."}`.
- Video plus JPEG preview and an invalid `clientID`: `{"error":"Invalid story ID."}`, so the media itself was accepted.

`public: false` is friends-only, not author-only. No video story was published live, so a successful video story upload is unverified.

### Android encoding

Export a finalized MP4 with the H.264 video encoder and AAC audio, and put the `moov` atom before `mdat` (not a fragmented MP4). Generate a JPEG frame for `photo`.

```kotlin
// MediaCodec / MediaMuxer, or Media3 Transformer:
// video: video/avc (H.264), yuv420p, at most 1280x720
// audio: audio/mp4a-latm (AAC)
// container: MPEG-4, not fragmented
val preview = MediaMetadataRetriever().run {
    setDataSource(videoFile.absolutePath)
    val frame = getFrameAtTime(0)
    release()
    frame
}
preview!!.compress(Bitmap.CompressFormat.JPEG, 80, previewOut)
val videoB64 = Base64.encodeToString(videoFile.readBytes(), Base64.NO_WRAP)
val photoB64 = Base64.encodeToString(previewOut.readBytes(), Base64.NO_WRAP)
```

ffmpeg equivalent:

```sh
ffmpeg -i input.mov -t 60 -vf "scale=1280:720:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p" -c:v libx264 -profile:v high -pix_fmt yuv420p -c:a aac -movflags +faststart -f mp4 video.mp4
ffmpeg -i video.mp4 -frames:v 1 -q:v 4 preview.jpg
```

Chat limit: 60 seconds and 8,000,000 bytes. Story limit: 10 seconds and 5,000,000 bytes.

The MCP converter uses `libx264` when ffmpeg has it, and `libopenh264` otherwise. Both produce finalized H.264 MP4.

---

## Audit-ported features (added 2026-12-30)

All routes below were recovered from the decompiled iOS binary (`Friends` v1.0.2 build 17) and verified against the live API using read-only calls, bogus-ID error-path probes (`00000000-0000-4000-8000-000000000000`, seq `0`), or safe DM tests in the `nib`↔`juni` DM (`8f292cf6-05da-4d13-9ec4-931b2472253d`).

### Notifications (`setNotificationRead`, `markNotificationOpened`, `clearNotifications`)
- **`POST /notifications/status`** (`apollo_set_notification_read`, `FUN_1002c27ec` / `FUN_1002d0fe8`):
  - Request: `{ "id": <positive-int>, "read": <boolean> }`
  - Error path verified live: `id: 0` → `400 {"error":"Check the notification."}`.
  - Success shape: `{ "ok": true }` (unverified live).
- **`POST /notifications/opened`** (`apollo_mark_notification_opened`, `0x1002c7bac`):
  - Request: `{ "id": <positive-int> }`
  - Error path verified live: `id: 0` → `400 {"error":"Check the notification."}`.
  - Success shape: `{ "ok": true }` (unverified live).
- **`POST /notifications/clear`** (`apollo_clear_notifications`, `FUN_1002cb8c4`):
  - Request: `{ "through": <positive-int> }`
  - Not probed live (account-level state change). Expected success: `{ "ok": true }`.

### Story pin, audience, and voting (`pinStory`, `setStoryAudience`, `voteStory`)
- **`POST /stories/{storyId}` — pin** (`apollo_pin_story`, `FUN_100367370`):
  - Request: `{ "action": "pin", "pinned": <boolean> }` (max 12 pinned stories per profile).
  - Error path verified live: bogus UUID → `404 {"error":"Story unavailable."}`.
  - Success shape: `{ "ok": true }` (unverified live).
- **`POST /stories/{storyId}` — audience** (`apollo_set_story_audience`, `FUN_1003684c0`):
  - Request: `{ "action": "audience", "public": <boolean> }`
  - Error path verified live: bogus UUID → `404 {"error":"Story unavailable."}`.
  - Success shape: `{ "ok": true }` (unverified live).
- **`POST /stories/{storyId}` — vote** (`apollo_vote_story`, `FUN_1005c717c`):
  - Request: `{ "vote": -1 | 0 | 1 }` (`1` = upvote, `0` = clear, `-1` = downvote).
  - Error path verified live: bogus UUID → `404 {"error":"Story unavailable."}`.
  - Success shape: `{ "ok": true }` (unverified live).

### Reports (`reportMessage`, `reportStory`, `reportProfile`, `reportEvent`)
Valid `reason` values (`REPORT_REASONS`): `"Spam"`, `"Inappropriate content"`, `"Harassment"`, `"Other"`.
- **`POST /messages/{seq}/report`** (`apollo_report_message`, `FUN_10017f914`): `{ "reason": "<reason>" }` — seq `0` → `404 {"error":"Message unavailable."}`.
- **`POST /stories/{storyId}`** (`apollo_report_story`, `FUN_10017e164`): `{ "reason": "<reason>" }` — **note: no `/report` suffix and no `action` key** (`POST /stories/{id}/report` returns `404 {"error":"Not found."}`). Bogus UUID → `404 {"error":"Story unavailable."}`.
- **`POST /profiles/{userId}/report`** (`apollo_report_profile`, `FUN_1001c1774`): `{ "reason": "<reason>" }` — bogus UUID → `404 {"error":"This item is no longer available."}`.
- **`POST /events/{eventId}/report`** (`apollo_report_event`, `FUN_1001c1774`): `{ "reason": "<reason>" }` — bogus UUID → `404 {"error":"This item is no longer available."}`.
- All report success shapes are `{ "ok": true }` (never sent live).

### Chat photos, view-once photos (`snap`), `replyTo`, GIFs, and receipts
- **`POST /rooms/{roomId}` corrections (verified live 2026-12-30):**
  - `photo`: base64-encoded JPEG string. **Verified live** (`seq 3324`, server returns `image: true`).
  - `snap`: **base64-encoded JPEG string** (NOT a boolean! Mutually exclusive with `photo` and `gifID`). Verified via bogus-room probe (`404 {"error":"Chat unavailable."}`).
  - `replyTo`: **integer message `seq`** (wire key is `replyTo`, not `reply`). Verified via bogus-room probe (`404 {"error":"Chat unavailable."}`).
  - `gifID`: Giphy ID or built-in Noto animated emoji ID (`"noto:<hex>"`, e.g. `"noto:1f525"`). **Verified live** (`seq 3326`, server echoes `"gifID": "noto:1f525"`).
  - `mentions`: array of `{ "id": "<user-uuid>", "username": "<handle>" }`.
- **`GET /messages/{seq}/photo`** (`getMessagePhoto` / `apollo_get_message_photo`):
  - **Verified live** on `seq 3324` → `200 image/jpeg` (raw JPEG bytes, magic `ff d8 ff`). Seq `0` → `404 {"error":"Image unavailable."}`.
- **`POST /messages/{seq}/open`** (`openViewOncePhoto` / `apollo_open_view_once_photo`, `FUN_10000ebac` / `FUN_100551bd8`):
  - Sends `POST` with `Cache-Control: no-store` and no body; returns raw `image/jpeg` bytes on success (one-time view).
  - Error path verified live: seq `0` → `404 {"error":"Photo unavailable."}`. Success shape unverified live.
- **`POST /chat/delivery`** (`sendDeliveryReceipts` / `apollo_send_delivery_receipts`, `FUN_1001e76e4`):
  - Request: `{ "messages": [<seq>, ...] }`
  - Error path verified live: `[0]` → `400 {"error":"Check the message list."}`.
- **`POST /rooms/{roomId}/viewed`** (`sendReadReceipts` / `apollo_send_read_receipts`, `FUN_1001f2d24`):
  - Request: `{ "messages": [<seq>, ...] }`
  - **Verified live** on `seq 3326` → `200 {"ok":true}`. `[0]` → `400 {"error":"Check the message list."}`.
- **GIF search (`searchGifs` / `apollo_search_gifs`):**
  - Built-in Noto animated emoji catalog (`https://fonts.gstatic.com/s/e/notoemoji/latest/<hex>/512.gif`, `gifID: "noto:<hex>"`) works offline with no API key.
  - Giphy search (`https://api.giphy.com/v1/gifs/search` / `trending`) requires `GIPHY_API_KEY` via options or environment variable (no third-party API key is embedded in the repo).

### Friends, Blasts, Music, Phone, and Account
- **`POST /links` — unfriend** (`removeFriend` / `apollo_remove_friend`, `FUN_1003852a8`):
  - Request: `{ "user": "<user-uuid>", "action": "remove" }`. Not probed live.
- **`POST /blasts`** (`sendBlast` / `apollo_send_blast`, `FUN_10018a818`):
  - Request: `{ "id": "<client-uuid>", "text": "<string>", "recipientIDs": ["<friend-uuid>", ...] }`.
  - Error paths verified live: empty text → `400 {"error":"Check text."}`; empty `recipientIDs` → `409 {"error":"None of the selected friends can receive this Blast. Your weekly Blast is still available."}`.
- **`POST /music`** (`browseMusic`, `getMusicPreview`, `fetchMusicClip` / `apollo_browse_music`):
  - Request: `{ "action": "browse" | "play" | "fetch" | "start" | "close", "clipId"?: "<id>" }`.
  - Verified live: returns `503 {"error":"Music is not available yet."}` while `/state` has `musicEnabled: false`.
- **`GET /phone`** (`getPhoneStatus` / `apollo_get_phone_status`, `FUN_10048deb0`):
  - **Verified live (read-only):** `200 {"available":false,"verified":false}`.
- **Client-only sensitive/irreversible routes (NOT exposed in MCP):**
  - `POST /phone/start` (`startPhoneVerification`) — `{ "number": "<e164>" }`
  - `POST /phone/check` (`checkPhoneVerification`) — `{ "number": "<e164>", "code": "<otp>" }`
  - `POST /phone/match` (`matchPhoneHashes`) — `{ "hashes": ["<sha256>", ...] }` (1–5,000 hashes)
  - `POST /phone/remove` (`removePhoneNumber`) — `{}`
  - `POST /logout` (`logout`) — `{}`
  - `DELETE /me` (`deleteAccount`) — no body


## Build 65 additions (iOS 1.0.2 build 65)

Compared with build 17 (1.0.2). The build 65 binary is not encrypted (`cryptid` 0, no `SC_Info`).

### Story reshares — `POST /story-reshares`

- **Client:** `reshareStory` / MCP `apollo_reshare_story`.
- **Body:** `{ "original": "<story-uuid>", "text": "<caption>", "public": true|false, "clientID": "<uuid>" }`.
  - `original` and `public` are required. An empty body, or a body without `original` or without `public`, returns 400 `{ "error": "Choose an original story and an audience." }`.
  - `text` is required as a field. Omitting it returns 400 `{ "error": "Check text." }`. The SDK sends `""` when the caption is omitted.
  - `public` is the audience of the new story. The iOS copy says "Same audience. Ends with the original story."
  - The app lowercases both UUIDs.
- **Response (live 200):** `{ "id": "<new-story-uuid>", "created": <unix>, "isPublic": true, "mentions": [] }`.
- **Read-back:** the new story is authored by the caller, with `image: 0`, `video: 0`, the caption in `text`, and `embed` `{ id, expires, author, image, video, text }` pointing at the original.
- **Errors:** a bogus original returns 409 `{ "error": "This story is unavailable or already on your story." }`. `GET /story-reshares` is 404.
- Earlier probes of `/stories/{id}/reshare`, `/stories/{id}/embed`, and `POST /stories/{id} { action: "reshare" }` were the wrong routes.
- **Live:** one reshare of juni story `1b6bab45-596f-4e27-b97d-4720eb4a64a6` with caption `[test]` and `public: true` created `a98642ed-29f6-4086-9dc2-08a055b3f27b`. It was deleted with `POST /stories/{id} { action: "delete" }` and was gone from `/state`. The original remained.

### Sessions — `GET /sessions`

- **Client:** `listSessions` / MCP `apollo_list_sessions`.
- **Live 200:** `{ "currentExpires": 1801104043, "sessions": [], "more": false }`.
- Build 65 decodes each session as `id`, `expires`, `admin`. The live list was empty, so those item fields were not observed.
- Revoke is described below.

### Ending sessions — `POST /sessions/end`

- **Status:** **Unverified live.** Recovered from iOS 1.0.2 (65); covered by offline unit tests only. No live request was sent.
- **Client:** `endSessions(target)`. Signs devices out; they must sign in again.
- **Body:** exactly one of:
  - `{ "id": "<session-id>" }` — end one session. The id is sent as the string returned by `GET /sessions`. MCP: `apollo_end_session { sessionId }`.
  - `{ "others": true }` — end every other session, including any not shown in the list, and keep the current one. MCP: `apollo_sign_out_other_sessions` (no arguments).
  - `{ "all": true }` — end every session, including the current one. **Client-only.** Not exposed through MCP, because it would revoke the MCP server's own token and break the server.
- The client rejects empty ids, false flags, unknown keys, and combinations of targets before sending.
- Both MCP tools are destructive mutations and are excluded from read-only mode.
- **Response:** the iOS app decodes the body as its generic `Reply` object, whose fields are all optional (`id`, `seq`, `created`, `replayed`, `isPublic`, and others). The app discards the decoded content. After `id` or `others`, it reloads `GET /sessions`; after `all`, it signs itself out locally. The exact JSON returned by the server is unknown. The SDK returns the received JSON object unchanged and does not require any particular field.

### Other build 65 surface not ported

| Item | Why skipped |
|---|---|
| `me/social/start`, `me/social/order`, `social/open/` | Social-link writes; profile reads for juni did not include `socialLinks` |
| `safety/report`, `safety/queue`, `safety/act`, `moderation/` | Safety/admin tooling |
| Story activity, mute story | UI strings exist; write route not confirmed |
| Custom reactions | Flag only; route not confirmed |
