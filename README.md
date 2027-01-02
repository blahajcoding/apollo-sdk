# Apollo SDK (unofficial)

Unofficial TypeScript client SDK (`@blahajcoding/apollo-client`) and Model Context Protocol server (`@blahajcoding/apollo-mcp`) for the **Apollo Social** iOS app (`com.asherdipps.Friends.dev`).

> **Disclaimer:** This project is **unofficial** and was produced by reverse-engineering the Apollo Social iOS app. It is **not affiliated with, endorsed by, or supported by Apollo Social or its author**. The API is private and may change without notice.

The MCP server supports both **stdio** and **Streamable HTTP** transports and exposes **95 tools** across reading, messaging, stories (including polls and Apple Music song mentions), notes, friends, events, profile, and bio.

- API wire shapes: [SHAPES.md](./SHAPES.md)
- Authentication (Google OAuth PKCE, session tokens, HTTP auth): [AUTH.md](./AUTH.md)
- systemd deployment notes: [deploy/README-deploy.md](./deploy/README-deploy.md)

## Install

Packages are published to **GitHub Packages**. GitHub Packages requires a GitHub token even for public packages. Add this to your user `~/.npmrc` (do not commit the token):

```ini
@blahajcoding:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_GITHUB_TOKEN
```

Use a personal access token (classic) with the `read:packages` scope. Then:

```bash
npm install @blahajcoding/apollo-client
```

The MCP server package is `@blahajcoding/apollo-mcp`.

## SDK usage

```ts
import { ApolloClient } from "@blahajcoding/apollo-client";

const client = new ApolloClient({
  token: process.env.APOLLO_SESSION_TOKEN,
});

const me = await client.getMe();
console.log(me.username);

const rooms = await client.listRooms();
const roomId = rooms[0]?.id;
if (roomId) {
  await client.sendMessage(roomId, { text: "hello from the SDK" });
}

await client.createStory({
  text: "hello from the SDK",
  isPublic: false,
  poll: { question: "Ship it?", options: ["Yes", "Not yet"] },
});

await client.setBio("building with the unofficial Apollo SDK");

const notes = await client.listNotes();
console.log(notes);
```

### Privacy and chat settings

`client.getPrivacy()` reads the current profile privacy. `client.setPrivacy(partial)` merges the given fields into the current settings and sends all four fields to Apollo. For example, `await client.setPrivacy({ bio: "nobody" })` hides your bio from other users. `age`, `bio`, `friendCount`, and `messages` each accept `everyone`, `friends`, or `nobody`.

`client.getChatPreferences()` and `client.setChatPreferences({ typing?, receipts? })` read and update typing indicators and read receipts, merging partial changes the same way. `client.getBlastsMuted()` and `client.setBlastsMuted(muted)` read and change whether blasts are muted. Updates from one client instance are serialized.

`apollo_get_privacy` returns all three groups of settings: `profilePrivacy`, `chatActivity`, and `blastsMuted`.

### Story collaborations and sending stories

Create a story first, then invite collaborators. `createStory()` does not send invitations.

```ts
const { id } = await client.createStory({ text: "join me", isPublic: false });

const eligible = await client.getStoryCollaborators(id); // { recipients, sent, remaining, isPublic }
await client.inviteStoryCollaborators(id, [eligible.recipients[0]]);
await client.removeStoryCollaborator(id, eligible.recipients[0]);

const friends = await client.getStoryShareRecipients(id); // { recipients, sent, isPublic }
await client.sendStory(id, [friends.recipients[0]]);

// From the invitee's side; both are unverified live.
await client.acceptStoryCollaboration(id);
await client.hideStoryCollaboration(id);
```

Invitations arrive as chat messages with `storyCard.kind === "tag"`; sent stories use `storyCard.kind === "share"`. `isPublic: false` stories are visible to friends. Before deleting a story, revoke its invitations and unsend the corresponding chat messages: deleting the story leaves those messages in chat, where the recipient sees "Story unavailable". See [SHAPES.md](./SHAPES.md) for exact requests and responses.

### Groups

Group chats are rooms whose `group` object is present. `members` lists the other members, not yourself.

`client.createGroup(memberIds)` calls `POST /rooms` and requires at least two other member IDs, because one member opens the existing direct chat. `client.previewGroupInvite(link)` and `client.joinGroupInvite(link)` accept a bare invitation UUID, an https link whose fragment is that UUID, or `friends://group/<uuid>`.

`client.getGroupInviteLink(roomId)` reads `GET /rooms/{roomId}/invite`. `client.setGroupAccess(roomId, mode, revision)` sends `open` (public), `close` (private), or `replace` (reset the invite link). `client.updateGroupDetails(roomId, { revision, name?, photo?, removePhoto? })` renames a group or changes its photo. `client.addGroupMember(roomId, friendId)` adds one friend. `client.leaveGroup(roomId)` leaves. `client.getGroupPhoto(roomId)` downloads the custom photo.

There is no separate public-group directory: public groups are joined through an invitation link. No remove-member endpoint was found. `chatPins` and `conversationSettings` are feature flags in `GET /state`. Pinning and muting are room-level controls (see Conversation controls) and work on direct and group chats.

A group could not be created live with only @juni, because a group needs two other members. Success responses for group mutations are therefore unverified. See [SHAPES.md](./SHAPES.md).

### Story media

`client.getStoryMedia(storyId)` returns `{ data, contentType, extension }`, where `data` is a `Uint8Array`. It checks `GET /state` to determine whether the story is a video: photos are fetched from `GET /stories/{storyId}`, and videos from `GET /stories/{storyId}/video`. Pass `{ thumbnailOnly: true }` as the second argument to get the still image from `GET /stories/{storyId}`.

`apollo_get_story_media` returns a text block with the story ID, content type, extension, and size, followed by the media itself as inline base64. Images use MCP `image` content; videos use an embedded `resource` with a binary `blob`. This works for remote MCP clients over the tunnel. The MCP tool limits media to 20 MiB; the SDK has no such limit.

### Story polls

`client.votePoll(storyId, choice)` votes on another user's story poll using a zero-based option index and returns `{ closed, choice, counts }`. Apollo does not allow voting in your own poll. `client.getPollResults(storyId)` reads the poll without voting; callers who have not voted may see only `{ closed }`. `GET /state` returns the poll definition but was not observed to include tallies. In the MCP, `apollo_list_stories` with `includePollResults: true` merges the fetched results into each story's `poll`.

### Notes

`client.setNote(text)` publishes a note of 1–60 characters, `client.listNotes()` lists your own and your friends' notes, and `client.voteNote(noteId, vote)` votes on another user's note. Notes expire automatically after about 24 hours, or can be removed earlier with `client.deleteNote(noteId)`, which returns `{ ok: true }`. If you already have a note, `setNote` reports an error; delete the existing note first or wait until it expires. Only vote `1` (upvote) has been confirmed live; `-1` (downvote) and `0` (clear vote) are inferred and unverified.

`ApolloClient` sends `User-Agent: curl/8.4.0` by default, because the API's Cloudflare layer rejects some default HTTP library user agents. See [AUTH.md](./AUTH.md) for how to obtain a session token.

## Conversation controls

`client.pinChat(roomId)` and `client.unpinChat(roomId)` call `POST /rooms/{roomId}/pin` with `{ pinned }`. `client.muteChat(roomId, until?)` and `client.unmuteChat(roomId)` call `POST /rooms/{roomId}/notifications` with `{ until }`: `-1` mutes until unmuted, `0` unmutes, and a Unix time in seconds ends a timed mute. `client.markChatUnread(roomId, { through, marker? })` calls `POST /rooms/{roomId}/unread`. `client.markChatRead(roomId, { through, reminder? })` and `client.clearChat(roomId, through?)` call `POST /rooms/{roomId}` with `action` `read` or `clear`. `client.blockUser(userId)` and `client.unblockUser(userId)` call `POST /blocks` with `{ user, blocked }`. `client.listBlockedUsers()` reads `blocked` from `GET /state`. See SHAPES.md for exact shapes.

## MCP server

95 tools:

| Area | Tools |
|---|---|
| Read | `apollo_get_me`, `apollo_list_chats`, `apollo_read_chat`, `apollo_list_stories`, `apollo_get_story_viewers`, `apollo_get_story_media`, `apollo_list_events`, `apollo_get_profile`, `apollo_find_user`, `apollo_list_notifications`, `apollo_list_notes`, `apollo_get_privacy`, `apollo_get_story_collaborators`, `apollo_get_story_share_recipients`, `apollo_preview_group_invite`, `apollo_get_group_invite_link`, `apollo_get_group_photo`, `apollo_list_blocked_users`, `apollo_get_chat_activity`, `apollo_get_story_detail`, `apollo_get_voice_message`, `apollo_get_video_message`, `apollo_list_sessions` |
| Sessions | `apollo_end_session`, `apollo_sign_out_other_sessions` |
| Messaging | `apollo_send_voice_message`, `apollo_send_video_message`, `apollo_send_message`, `apollo_react_message`, `apollo_unsend_message`, `apollo_reply_to_story`, `apollo_reply_to_note`, `apollo_edit_message`, `apollo_set_typing` |
| Stories | `apollo_reshare_story`, `apollo_create_story` (photo/text/video, optional poll, optional Apple Music `songLink`), `apollo_vote_poll`, `apollo_delete_story`, `apollo_invite_story_collaborators`, `apollo_remove_story_collaborator`, `apollo_accept_story_collaboration`, `apollo_hide_story_collaboration`, `apollo_send_story`, `apollo_mark_story_viewed` |
| Notes | `apollo_set_note`, `apollo_vote_note`, `apollo_delete_note` |
| Settings | `apollo_set_chat_preferences`, `apollo_set_blasts_muted` |
| Friends | `apollo_list_friend_requests` (read-only), `apollo_add_friend`, `apollo_accept_friend`, `apollo_decline_friend`, `apollo_cancel_friend` |
| Profile | `apollo_set_profile`, `apollo_set_bio`, `apollo_set_privacy` |
| Groups | `apollo_create_group`, `apollo_update_group_details`, `apollo_add_group_member`, `apollo_leave_group`, `apollo_set_group_access`, `apollo_join_group_invite` |
| Conversation controls | `apollo_pin_chat`, `apollo_unpin_chat`, `apollo_mute_chat`, `apollo_unmute_chat`, `apollo_mark_chat_unread`, `apollo_mark_chat_read`, `apollo_clear_chat`, `apollo_block_user`, `apollo_unblock_user` |
| Events | `apollo_create_event`, `apollo_rsvp_event`, `apollo_cancel_event` |

Pass `--read-only` or set `APOLLO_READ_ONLY=1` to expose only the 28 read-only tools.

### stdio (default)

```bash
export APOLLO_SESSION_TOKEN="<your-session-token>"
node packages/apollo-mcp/dist/src/index.js
```

### Streamable HTTP

```bash
export APOLLO_SESSION_TOKEN="<your-apollo-session-token>"
export APOLLO_MCP_HOST="127.0.0.1"
export APOLLO_MCP_PORT="8765"
export APOLLO_MCP_PATH="/mcp"
export APOLLO_MCP_AUTH_TOKEN="<a-strong-random-bearer>"   # recommended whenever the server is reachable beyond localhost

node packages/apollo-mcp/dist/src/index.js --http
```

| Variable | Default | Purpose |
|---|---|---|
| `APOLLO_SESSION_TOKEN` | *(required)* | Apollo Social API bearer token |
| `APOLLO_MCP_HTTP` | unset | Set to `1` (or pass `--http`) for Streamable HTTP |
| `APOLLO_MCP_HOST` | `0.0.0.0` | Bind address |
| `APOLLO_MCP_PORT` | `8765` | Listen port |
| `APOLLO_MCP_PATH` | `/mcp` | MCP endpoint path |
| `APOLLO_MCP_AUTH_TOKEN` | unset | If set, `/mcp` requires `Authorization: Bearer <token>`. If unset, no inbound auth is enforced. |
| `APOLLO_READ_ONLY` | unset | Set to `1` (or pass `--read-only`) for the 28 read-only tools |
| `APOLLO_API_BASE_URL` | `https://friends-mobile-api.asherdipps.chatgpt.site` | Override the upstream API base URL |

| `APOLLO_WHISPER_DIR` | `~/.local/share/apollo-voice` | Local faster-whisper installation for `apollo_get_voice_message` with `transcribe: true`: `venv/bin/python` and pre-downloaded models in `models/` |
| `APOLLO_WHISPER_MODEL` | `base` | Downloaded faster-whisper model used for local transcription |
| `APOLLO_FFMPEG`, `APOLLO_FFPROBE` | `ffmpeg`, `ffprobe` | Commands used to inspect and convert outgoing voice messages |

### Write rate limits

The MCP server limits write tools to prevent spam. Read tools are unlimited. State is kept in memory and shared by all stdio and HTTP sessions in the same process; restarting the server resets it. All limits use sliding windows.

| Limit | Default | Override variable |
|---|---|---|
| Messages per minute per room | 6 | `APOLLO_MCP_LIMIT_MESSAGES_PER_ROOM_PER_MINUTE` |
| Messages per minute overall | 20 | `APOLLO_MCP_LIMIT_MESSAGES_PER_MINUTE` |
| Identical messages per 10 minutes, across all rooms | 3 | `APOLLO_MCP_LIMIT_DUPLICATE_MESSAGES` |
| New recipients per hour | 15 | `APOLLO_MCP_LIMIT_NEW_RECIPIENTS_PER_HOUR` |
| Friend requests per hour | 20 | `APOLLO_MCP_LIMIT_FRIEND_REQUESTS_PER_HOUR` |
| Other writes per minute overall | 30 | `APOLLO_MCP_LIMIT_OTHER_WRITES_PER_MINUTE` |

- **Messages:** `apollo_send_message` (text, GIFs, photos and view-once photos), voice and video messages, story and note replies, message edits, sending stories to friends, story collaboration invitations, and Blasts. Sending a story or a collaboration invitation to several friends counts once per friend. A Blast, which Apollo allows once a week, counts as one overall message and doesn't use the new-recipient allowance.
- **Identical messages:** text is lowercased and whitespace is collapsed before comparing. Messages without text aren't compared.
- **New recipients:** a room or user that this server process hasn't messaged in the last 24 hours. After a restart, the first message to each recipient counts as new.
- **Friend requests:** `apollo_add_friend`. Accepting, declining and removing friends count as other writes.
- **Other writes:** every remaining write tool, including stories, notes, reactions, events and chat housekeeping such as marking a chat read.

When a limit is reached, the tool returns `isError: true` with a message such as `Rate limited: 6 messages per minute per room. Try again in 12 seconds.` Requests aren't queued. Rejected calls don't consume any allowance. A call that passes the limits is counted before it's sent to Apollo, even if Apollo then returns an error.

Set `APOLLO_MCP_RATE_LIMITS=off` to disable all limits. Set an individual override to a positive integer to change that limit, or to `off` to disable just that limit. Restart the server after changing these variables.

## Develop

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

npm workspaces also work (`npm install && npm run build && npm test`).

## License

[MIT](./LICENSE) © 2026 Juniper
