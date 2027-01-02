# Apollo Social iOS → SDK Deep Audit

Audited against decompiled Apollo iOS app `Friends` (`com.asherdipps.Friends.dev`, **v1.0.2 build 17**, including `MessageNotification.appex` and `StoryUploadWidget.appex`) and live `GET /state` feature flags observed on **2026-12-30**.

Every HTTP call site across `FUN_1005531d4` (JSON request), `FUN_100552fd0` (form/body request), `FUN_100551bd8` (binary POST/GET), and `FUN_1005528c8` (multipart/upload) was enumerated and verified against `packages/apollo-client` and `packages/apollo-mcp`.

---

## Live `GET /state` Feature Flags (2026-12-30)

| Flag | Live value | SDK status | Notes |
|---|---|---|---|
| `canCancelEvents` | `true` | **Supported** | `cancelEvent` / `apollo_cancel_event` |
| `canRetryStories` | `true` | **Supported** | Idempotent `clientID` on `createStory` |
| `receiptRoutes` | `true` | **Ported now** | `sendDeliveryReceipts`, `sendReadReceipts` |
| `collaborationInvites` | `true` | **Supported** | `inviteStoryCollaborators`, `acceptStoryCollaboration`, etc. |
| `storyCards` | `true` | **Supported** | `sendStory`, `replyToStory` |
| `storyReshares` | `true` | **Ported in build 65** | `reshareStory` / `apollo_reshare_story`: `POST /story-reshares { original, text, public, clientID }` |
| `messageEditing` | `true` | **Supported** | `editMessage` / `apollo_edit_message` |
| `messageControls` | `true` | **Supported** | `editMessage`, `unsendMessage`, `reactToMessage`, `replyTo` |
| `publicGroups` | `true` | **Supported** | `setGroupAccess`, `previewGroupInvite`, `joinGroupInvite` |
| `chatVideos` | `true` | **Supported** | `sendVideoMessage`, `getVideoMessage` |
| `groupDetails` | `true` | **Supported** | `updateGroupDetails`, `getGroupPhoto` |
| `canReportMessages` | `true` | **Ported now** | `reportMessage` / `apollo_report_message` |
| `canReportEvents` | `true` | **Ported now** | `reportEvent` / `apollo_report_event` |
| `canReportProfiles` | `true` | **Ported now** | `reportProfile` / `apollo_report_profile` |
| `chatPins` | `true` | **Supported** | `pinChat`, `unpinChat` |
| `conversationSettings` | `true` | **Supported** | `muteChat`, `markChatRead`, `markChatUnread`, `clearChat` |
| `musicEnabled` | `false` | **Ported now** | `browseMusic`, `getMusicPreview`, `fetchMusicClip` (server returns 503 while disabled) |
| `sessionControls` | `true` | **Ported in build 65** | `listSessions` / `apollo_list_sessions`: `GET /sessions`. `endSessions` / `apollo_end_session`, `apollo_sign_out_other_sessions`: `POST /sessions/end` (unverified live; `all` is client-only) |
| `sharedUpvotes` | `true` | **Ported now** | `voteStory` / `apollo_vote_story` |
| `profileHandles` | `true` | **Supported** | `username` on profiles, `findUser`, `setProfile` |
| `accountVerified` | `false` | **Supported (read)** | Preserved in `/state` |
| `accountApolloAffiliated` | `false` | **Supported (read)** | Preserved in `/state` |

---

## Complete Feature & Route Inventory

### 1. Authentication & Account

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /challenge` | **Supported** | `getChallenge` | — (auth flow) | Verified live |
| `POST /login` (Google OIDC) | **Supported** | `login` | — (auth flow) | Verified live |
| `POST /login` (Sign in with Apple) | **Skipped** | — | — | iOS-only ASAuthorizationAppleIDProvider token |
| `GET /me` | **Supported** | `getMe` | `apollo_get_me` | Verified live |
| `PUT /me` | **Supported** | `setProfile` | `apollo_set_profile` | Verified live |
| `POST /me/bio` | **Supported** | `setBio` | `apollo_set_bio` | Verified live |
| `GET /state` (ETag + `X-Huddle-Room`) | **Supported** | `pollState` | `apollo_list_*` | Verified live |
| `POST /logout` | **Ported now (client-only)** | `logout` | *Excluded (sensitive)* | Unit-tested; not probed live |
| `DELETE /me` | **Ported now (client-only)** | `deleteAccount` | *Excluded (irreversible)* | Unit-tested; not probed live |

### 2. Chat, Messaging, Media & Receipts

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /rooms` (create DM) | **Supported** | `createRoom` | `apollo_send_message` | Verified live |
| `POST /rooms/{id}` (text, photo, mentions) | **Supported** | `sendMessage` | `apollo_send_message` | Verified live (photo seq 3324) |
| `POST /rooms/{id}` (`replyTo` fix) | **Ported now (fixed)** | `sendMessage({ replyTo })` | `apollo_send_message` | Error-path verified live; unit-tested |
| `POST /rooms/{id}` (view-once `snap` base64 JPEG fix) | **Ported now (fixed)** | `sendMessage({ snap })` | `apollo_send_message` | Error-path verified live; unit-tested |
| `POST /rooms/{id}` (`gifID` + Noto/Giphy search) | **Ported now** | `sendMessage({ gifID })`, `searchGifs` | `apollo_send_message`, `apollo_search_gifs` | **Verified live** (seq 3326 `noto:1f525`) |
| `GET /messages/{seq}/photo` | **Ported now** | `getMessagePhoto` | `apollo_get_message_photo` | **Verified live** (seq 3324 → `image/jpeg`) |
| `POST /messages/{seq}/open` (view-once) | **Ported now** | `openViewOncePhoto` | `apollo_open_view_once_photo` | Error-path verified live (seq 0 → 404); success unverified |
| `POST /rooms/{id}/voice` & `GET /messages/{seq}/voice` | **Supported** | `sendVoiceMessage`, `getVoiceMessage` | `apollo_send_voice_message`, `apollo_get_voice_message` | Verified live |
| `POST /rooms/{id}/video` & `GET /messages/{seq}/video` | **Supported** | `sendVideoMessage`, `getVideoMessage` | `apollo_send_video_message`, `apollo_get_video_message` | Verified live |
| `POST /rooms/{id}/history` | **Supported** | `getRoomHistory` | `apollo_read_chat` | Verified live |
| `POST /rooms/{id}/read` | **Supported** | `markRoomRead` | `apollo_mark_chat_read` | Verified live |
| `POST /rooms/{id}/unread` | **Supported** | `markRoomUnread` | `apollo_mark_chat_unread` | Verified live |
| `POST /rooms/{id}/pin` / `unpin` | **Supported** | `pinChat`, `unpinChat` | `apollo_pin_chat`, `apollo_unpin_chat` | Verified live |
| `POST /rooms/{id}/mute` / `unmute` | **Supported** | `muteChat`, `unmuteChat` | `apollo_mute_chat`, `apollo_unmute_chat` | Verified live |
| `POST /rooms/{id}/clear` | **Supported** | `clearChat` | `apollo_clear_chat` | Verified live |
| `POST /rooms/{id}/typing` & `GET /rooms/{id}/activity` | **Supported** | `setTyping`, `getChatActivity` | `apollo_set_typing`, `apollo_get_chat_activity` | Verified live |
| `POST /messages/{seq}/edit` | **Supported** | `editMessage` | `apollo_edit_message` | Verified live |
| `POST /messages/{seq}/reaction` | **Supported** | `reactToMessage` | `apollo_react_message` | Verified live |
| `POST /messages/{seq}/unsend` | **Supported** | `unsendMessage` | `apollo_unsend_message` | Verified live (seqs 3324–3326) |
| `POST /chat/delivery` | **Ported now** | `sendDeliveryReceipts` | `apollo_send_delivery_receipts` | Error-path verified live (`[0]` → 400); success unverified |
| `POST /rooms/{id}/viewed` | **Ported now** | `sendReadReceipts` | `apollo_send_read_receipts` | **Verified live** (seq 3326 → 200 `{ok:true}`) |

### 3. Groups

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /groups` | **Supported** | `createGroup` | `apollo_create_group` | Verified live |
| `POST /groups/{id}/details` | **Supported** | `updateGroupDetails` | `apollo_update_group_details` | Verified live |
| `GET /groups/{id}/photo` | **Supported** | `getGroupPhoto` | `apollo_get_group_photo` | Verified live |
| `POST /groups/{id}/members` | **Supported** | `addGroupMember` | `apollo_add_group_member` | Verified live |
| `POST /groups/{id}/leave` | **Supported** | `leaveGroup` | `apollo_leave_group` | Verified live |
| `POST /groups/{id}/access` | **Supported** | `setGroupAccess` | `apollo_set_group_access` | Verified live |
| `GET /groups/{id}/invite` | **Supported** | `getGroupInviteLink` | `apollo_get_group_invite_link` | Verified live |
| `GET /groups/invite/{code}` & `POST /groups/invite/{code}/join` | **Supported** | `previewGroupInvite`, `joinGroupInvite` | `apollo_preview_group_invite`, `apollo_join_group_invite` | Verified live |

### 4. Stories & Music

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /stories` (text, photo, video, poll, Apple Music `songLink`) | **Supported** | `createStory` | `apollo_create_story` | Verified live |
| `POST /publish/stories` | **Skipped** | — | — | Background-upload alias of `POST /stories`; SDK already sends idempotent `clientID` |
| `DELETE /stories/{id}` | **Supported** | `deleteStory` | `apollo_delete_story` | Verified live |
| `GET /stories/{id}`, `/photo`, `/video`, `/views` | **Supported** | `getStoryDetail`, `getStoryMedia`, `getStoryViewers` | `apollo_get_story_detail`, `apollo_get_story_media`, `apollo_get_story_viewers` | Verified live |
| `POST /stories/{id}/view` | **Supported** | `markStoryViewed` | `apollo_mark_story_viewed` | Verified live |
| `POST /stories/{id}/reply` | **Supported** | `replyToStory` | `apollo_reply_to_story` | Verified live |
| `POST /stories/{id}/send` & `GET /stories/{id}/recipients` | **Supported** | `sendStory`, `getStoryShareRecipients` | `apollo_send_story`, `apollo_get_story_share_recipients` | Verified live |
| `GET/POST /stories/{id}/collaborators` (+ accept/hide/remove) | **Supported** | `getStoryCollaborators`, `inviteStoryCollaborators`, etc. | `apollo_*_story_collaborator*` | Verified live |
| `POST /stories/{id}/poll` & `GET /stories/{id}/poll` | **Supported** | `votePoll`, `getPollResults` | `apollo_vote_poll` | Verified live |
| `POST /stories/{id}` (`action: "pin"`) | **Ported now** | `pinStory` | `apollo_pin_story` | Error-path verified live (404); success unverified |
| `POST /stories/{id}` (`action: "audience"`) | **Ported now** | `setStoryAudience` | `apollo_set_story_audience` | Error-path verified live (404); success unverified |
| `POST /stories/{id}` (`vote: -1 | 0 | 1`) | **Ported now** | `voteStory` | `apollo_vote_story` | Error-path verified live (404); success unverified |
| `POST /music` (`browse` / `play` / `fetch`) | **Ported now** | `browseMusic`, `getMusicPreview`, `fetchMusicClip` | `apollo_browse_music` | Verified live (503 while `musicEnabled: false`) |
| Story reshares `POST /story-reshares` | **Ported in build 65** | `reshareStory` | `apollo_reshare_story` | Verified live: created one reshare of a juni story, saw `embed`, deleted it |

### 5. Events

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /events` (create) | **Supported** | `createEvent` | `apollo_create_event` | Verified live |
| `POST /publish/events` | **Skipped** | — | — | Background-upload alias of `POST /events`; SDK already sends `clientID` |
| `POST /events` (RSVP) | **Supported** | `rsvpEvent` | `apollo_rsvp_event` | Verified live |
| `POST /events` (`action: "cancel"`) | **Supported** | `cancelEvent` | `apollo_cancel_event` | Verified live |
| `POST /events` (`action: "edit"`) | **Ported now** | `editEvent` | `apollo_edit_event` | Error-path & validation verified live; success unverified |
| `GET /events/{id}/photo` | **Supported** | `getEventPhoto` | — | Verified live |

### 6. Notes, Profiles, Friends, Discovery, Privacy, Blasts

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /me/note` (`{ text }` to set, `{ remove }` to delete), `POST /notes/{id}/vote` | **Supported** | `setNote`, `deleteNote`, `voteNote` | `apollo_set_note`, `apollo_delete_note`, `apollo_vote_note` | Verified live |
| `POST /rooms/{id}` (`noteReply`) | **Ported now** | `replyToNote` | `apollo_reply_to_note` | **Verified live** (seq 3476; received `noteReply.id`) |
| `GET /profiles/{id}`, `POST /find`, `POST /discover` | **Supported** | `getProfile`, `findUser`, `discoverUsers` | `apollo_get_profile`, `apollo_find_user` | Verified live |
| `GET /state` (`incoming`, `outgoing`) | **Supported** | `listFriendRequests` | `apollo_list_friend_requests` | Unit-tested |
| `POST /links` (request/accept/decline/cancel) | **Supported** | `addFriend`, `acceptFriend`, `declineFriend`, `cancelFriend` | `apollo_*_friend` | Verified live |
| `POST /links` (`action: "remove"` — unfriend) | **Ported now** | `removeFriend` | `apollo_remove_friend` | Unit-tested; not probed live |
| `POST /blocks` & `GET /blocks` | **Supported** | `blockUser`, `unblockUser`, `listBlockedUsers` | `apollo_block_user`, `apollo_unblock_user`, `apollo_list_blocked_users` | Verified live |
| `GET/PUT /me/privacy`, chat prefs, blast mute | **Supported** | `getPrivacy`, `setPrivacy`, `setChatPreferences`, `setBlastsMuted` | `apollo_*_privacy`, `apollo_set_chat_preferences`, `apollo_set_blasts_muted` | Verified live |
| `POST /blasts` | **Ported now** | `sendBlast` | `apollo_send_blast` | Error-path verified live (400/409); success unverified |

### 7. Notifications

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /notifications/history` | **Supported** | `listNotifications` | `apollo_list_notifications` | Verified live |
| `POST /notifications/status` | **Ported now** | `setNotificationRead` | `apollo_set_notification_read` | Error-path verified live (400); success unverified |
| `POST /notifications/opened` | **Ported now** | `markNotificationOpened` | `apollo_mark_notification_opened` | Error-path verified live (400); success unverified |
| `POST /notifications/clear` | **Ported now** | `clearNotifications` | `apollo_clear_notifications` | Unit-tested; not probed live |
| `POST /notifications/device` | **Skipped** | — | — | iOS APNs device token & `previewKey` registration |

### 8. Reports

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `POST /messages/{seq}/report` | **Ported now** | `reportMessage` | `apollo_report_message` | Error-path verified live (404); never sent live |
| `POST /stories/{id}` (`{ reason }`) | **Ported now** | `reportStory` | `apollo_report_story` | Error-path verified live (404); never sent live |
| `POST /profiles/{id}/report` | **Ported now** | `reportProfile` | `apollo_report_profile` | Error-path verified live (404); never sent live |
| `POST /events/{id}/report` | **Ported now** | `reportEvent` | `apollo_report_event` | Error-path verified live (404); never sent live |

### 9. Phone Contacts & Verification

| Feature / Route | Status | Client Method | MCP Tool | Verification |
|---|---|---|---|---|
| `GET /phone` | **Ported now** | `getPhoneStatus` | `apollo_get_phone_status` | **Verified live** (`{available:false,verified:false}`) |
| `POST /phone/start` | **Ported now (client-only)** | `startPhoneVerification` | *Excluded (SMS/PII)* | Unit-tested; not probed live |
| `POST /phone/check` | **Ported now (client-only)** | `checkPhoneVerification` | *Excluded (SMS/PII)* | Unit-tested; not probed live |
| `POST /phone/match` | **Ported now (client-only)** | `matchPhoneHashes` | *Excluded (contact upload)* | Unit-tested; not probed live |
| `POST /phone/remove` | **Ported now (client-only)** | `removePhoneNumber` | *Excluded (sensitive)* | Unit-tested; not probed live |

### 10. Skipped iOS-Only Plumbing & Extensions

| Component | Reason Skipped |
|---|---|
| `MessageNotification.appex` | iOS Notification Service Extension (decrypts APNs push previews with local `previewKey`) |
| `StoryUploadWidget.appex` | iOS WidgetKit / ActivityKit Live Activity for background story upload progress |
| `POST /notifications/device` | iOS APNs token registration |
| Local UI / Apple frameworks | Liquid Glass styling, Camera/PhotosUI capture, MapKit/CoreLocation pickers, on-device Speech dictation/captions, Keychain storage, QR code/deep-link routing, `MessageUI` SMS invite sheet |
| Third-party API keys in binary | Embedded Giphy key intentionally **not** copied into the public repo; `searchGifs` reads `GIPHY_API_KEY` from options or environment |


## Build 65 diff (1.0.2 build 65 vs build 17)

The newer IPA is still version 1.0.2, build **65**. Binary `cryptid` is 0 and there is no `SC_Info`, so it is not encrypted. Build 17's binary had `cryptid` 1. This IPA has no notification or story-upload extensions.

New Swift sources: `AccountAccess.swift`, `AdminTools.swift`, `FriendNotes.swift`, `MediaPermission.swift`, `MessageEditing.swift`, `Model.swift`, `SafetyInbox.swift`, `SocialProfiles.swift`.

| Item | Build | SDK |
|---|---|---|
| `POST /story-reshares` `{ original, text, public, clientID }` | 65 | Ported |
| `GET /sessions` | 65 | Ported (read) |
| `POST /sessions/end` `{ others }` / `{ all }` / `{ id }` | 65 | Ported `endSessions`; MCP `apollo_end_session` and `apollo_sign_out_other_sessions`. `all` is client-only. **Unverified live** (unit tests only) |
| `me/social/start`, `me/social/order`, `social/open/` | 65 | Skipped, social links |
| `safety/report`, `safety/queue`, `safety/act`, `moderation/` | 65 | Skipped, safety/admin |
| `/notifications` | 65 | Existing notification tools cover the known notification routes |
| Flags `sessionControls`, `sharedUpvotes`, `storyActivity`, `customReactions`, `profileHandles`, `profileLinkOrder`, `notificationMutes`, `storyWindow` | 65 | Typed on `AppState` where added; shared upvotes, profile handles, chat pin/mute, message editing, and note replies were already in the SDK |
| Story `embed` | already readable | unchanged |
| Message `editCount`, `noteReply` | already ported | unchanged |

## MCP write rate limits

All MCP write tools are registered through `rateLimitedServer` in `packages/apollo-mcp/src/rate-limit.ts`. The limiter is shared by the whole process and stores sliding windows in memory. Reads are unlimited. Defaults: 6 messages/minute/room, 20 messages/minute overall, 3 identical normalized texts/10 minutes, 15 new recipients/hour, 20 friend requests/hour, and 30 other writes/minute. See the README for configuration. These limits are enforced by this MCP server only; they don't change Apollo's own server-side limits.
