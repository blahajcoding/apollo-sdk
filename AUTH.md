# Apollo Social — Authentication & Self-Serve Google OAuth PKCE

## Summary

Apollo Social authenticates API requests with a single long-lived Bearer token:

```http
Authorization: Bearer <session_token>
```

There is **no** `/refresh` endpoint, **no** App Attest / DeviceCheck, **no** HMAC request signing, and **no** TLS certificate pinning.

There are two ways to obtain `APOLLO_SESSION_TOKEN`:
1. **Self-serve Google OAuth 2.0 PKCE** (recommended to try first — no iOS device required).
2. **Keychain / traffic token fallback** (lift `APOLLO_SESSION_TOKEN` from an existing official app session).

---

## Extracted Public OAuth Configuration (from `Info.plist` & Binary)

These are **public** client identifiers shipped inside `Friends.app/Info.plist` (not secrets):

- **`GOOGLE_CLIENT_ID`:** `1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c.apps.googleusercontent.com`
- **Reversed Client ID Scheme (`CFBundleURLSchemes`):** `com.googleusercontent.apps.1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c`
- **Redirect URI used by the iOS app (`FUN_100581a94`):**
  `com.googleusercontent.apps.1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c:/oauthredirect`
- **OAuth Authorization Endpoint:** `https://accounts.google.com/o/oauth2/v2/auth`
- **OAuth Token Endpoint:** `https://oauth2.googleapis.com/token`
- **Scope:** `openid` (exact string in `FUN_100581a94`; no `email` or `profile` scope requested)
- **PKCE Method:** `S256` (`code_challenge = base64url(SHA256(code_verifier))`, no padding)

*(Note: `Info.plist` also embeds a `GIPHY_API_KEY` for GIF search; it is unrelated to authentication and intentionally omitted.)*

---

## Exact Google Sign-In Flow (Recovered from `FUN_100581a94` & `FUN_100582538`)

### Step 1 — Fetch Server Challenge Nonce
```http
POST https://friends-mobile-api.asherdipps.chatgpt.site/challenge
Content-Type: application/json

{}
```
Response:
```json
{ "nonce": "<server-nonce>" }
```
*(In `FUN_100581a94`, the `nonce` parameter passed to Google's auth URL comes from the caller — matching `POST /challenge` at `L900353` so Google embeds that exact `nonce` into the returned `id_token` JWT.)*

### Step 2 — Generate PKCE & State
- `state`: random UUID (`crypto.randomUUID()`)
- `code_verifier`: high-entropy random string (app concatenates two UUIDs; RFC 7636 allows 43–128 chars from `[A-Za-z0-9-._~]`)
- `code_challenge`: `base64url(SHA256(code_verifier))` (replace `+` -> `-`, `/` -> `_`, strip `=`)

### Step 3 — Authorize with Google
Open:
```
https://accounts.google.com/o/oauth2/v2/auth
  ?client_id=1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c.apps.googleusercontent.com
  &response_type=code
  &redirect_uri=<REDIRECT_URI>
  &scope=openid
  &state=<state>
  &nonce=<nonce>
  &code_challenge=<code_challenge>
  &code_challenge_method=S256
```

#### Crucial Detail: Loopback vs. Custom Scheme Redirect URI
Because `1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c` is registered in Google Cloud as an **iOS** OAuth 2.0 client ID:
- **Custom Scheme (`com.googleusercontent.apps.1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c:/oauthredirect`):** Guaranteed to be accepted by Google's OAuth server. On a desktop browser, after signing in, Google redirects to that custom scheme; the browser logs/shows the failed custom-scheme navigation URL containing `?state=...&code=...`. Copying that URL (or `code`) into our CLI completes the exchange cleanly.
- **Loopback (`http://127.0.0.1:<port>/oauthredirect`):** Convenient automatic callback if Google permits it, **but Google typically returns `Error 400: redirect_uri_mismatch` for loopback URIs on iOS-type OAuth clients** (loopback is auto-allowed on Desktop clients, not iOS clients).

Our `googleAuth` helper supports **both** modes:
- `mode: "custom-scheme"` (default / highest reliability — prints URL, prompts for pasted redirect URL or `code`).
- `mode: "loopback"` (starts a temporary `127.0.0.1` HTTP server on an ephemeral port and captures `code` automatically if Google accepts it).

### Step 4 — Exchange Code for Google `id_token`
```http
POST https://oauth2.googleapis.com/token
Content-Type: application/x-www-form-urlencoded

code=<auth_code>&client_id=1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c.apps.googleusercontent.com&redirect_uri=<SAME_REDIRECT_URI>&code_verifier=<code_verifier>&grant_type=authorization_code
```
Response includes `{ "id_token": "<jwt>" }`.

### Step 5 — Exchange Google `id_token` for Apollo Session Token
```http
POST https://friends-mobile-api.asherdipps.chatgpt.site/login
Content-Type: application/json

{ "provider": "google", "token": "<id_token>" }
```
Response:
```json
{ "token": "<apollo_session_token>" }
```

### Step 6 — Verify Session
```http
GET https://friends-mobile-api.asherdipps.chatgpt.site/me
Authorization: Bearer <apollo_session_token>
```

---

## Verdict: Will Self-Serve Google PKCE Work?

**Yes — very likely, with one detail requiring a live check:**
- Apollo's Google OAuth client is a public PKCE client (no client secret).
- The exact `client_id`, `scope=openid`, `code_challenge_method=S256`, `nonce`, and custom-scheme `redirect_uri` are all known from static analysis, so we can mint a genuine Google `id_token` whose `aud` matches Apollo's client ID.
- **Single detail needing a live check:** Whether Google allows `http://127.0.0.1:<port>` loopback for this iOS client ID (probably not — use `custom-scheme` paste-back instead), and whether Apollo's `POST /login` enforces any server-side check beyond standard Google `id_token` `aud` + `nonce` verification (such as a Darwin/CFNetwork `User-Agent` check, which is easy to adjust if encountered).

---

## Fallback: Lifting `APOLLO_SESSION_TOKEN` from the Official App

If you prefer Sign in with Apple or don't want to run Google OAuth:
1. Because the app has **no TLS certificate pinning**, you can inspect a single `GET /me` or `GET /state` request from your own iOS device using a local HTTPS proxy (e.g., Proxyman or mitmproxy) and copy the `Authorization: Bearer <token>` value.
2. Export it as `APOLLO_SESSION_TOKEN` in your environment or MCP client config.
3. Keep the token secret — it is long-lived until `POST /logout` is called or the server revokes it.

## Profile / avatar (recovered live, 2026-12-29)
- Account is auto-provisioned on first `POST /login`; `GET /me` returns `{"profile": null}` until onboarded.
- Onboard / edit profile: `PUT /me` with JSON body `{ "name", "username", "birthday": "YYYY-MM-DD", "avatar"?, ... }`.
  - `birthday` is required to finish setup (server rejects with `{"error":"Check your age."}` otherwise); must be an adult DOB.
  - Avatar is set by the key **`avatar`** = base64-encoded JPEG string in the same `PUT /me` body. Unknown keys (`picture`, `photo`, `image`, `localPicture`, `pfp`) are silently ignored. A successful avatar write bumps `profile.revision` to a new UUID. ~512x512 JPEG (~26 KB) is accepted.
- Fetch any user's avatar: `GET /avatar/{userId}` -> `image/jpeg` (404 JSON if none set). Cache-bust with `profile.revision`.


## Transport & Cloudflare Note (2026-12-29)
- Send a standard `User-Agent` header (e.g. `User-Agent: curl/8.4.0`) on all HTTP requests. Default Python `urllib`/`requests` User-Agents trigger Cloudflare error 1010 (`browser_signature_banned`). `@blahajcoding/apollo-client` sets `User-Agent: curl/8.4.0` by default.

## MCP HTTP Server Auth (`APOLLO_MCP_AUTH_TOKEN`)
When running `@blahajcoding/apollo-mcp` in Streamable HTTP mode (`--http` or `APOLLO_MCP_HTTP=1`):
- `APOLLO_SESSION_TOKEN` is still required for authenticating outbound requests to the Apollo Social API.
- `APOLLO_MCP_AUTH_TOKEN` is **optional** for authenticating *inbound* MCP clients:
  - When set, every request to `/mcp` (GET/POST/DELETE) must include `Authorization: Bearer <APOLLO_MCP_AUTH_TOKEN>` (constant-time compared); missing or wrong tokens receive `401 Unauthorized`.
  - When unset, no inbound bearer check is performed — only run without `APOLLO_MCP_AUTH_TOKEN` on a trusted private network (such as a private Tailscale tailnet).
  - `GET /health` returns `200 {"ok":true,"service":"apollo-social-mcp","sessions":<n>}` without auth for systemd/health monitoring.

## Apple Music / iTunes Lookup Note (Phase 4)
- Story song mentions use `songLink: "apple:<cc>:<trackId>"` on `POST /stories` (no Apple Music API key or OAuth required).
- Optional metadata lookup (`lookupAppleMusicSong` / `apollo_create_story` with `verifySong: true`) queries the public `https://itunes.apple.com/lookup?id=<trackId>&country=<cc>&entity=song` endpoint using `User-Agent: curl/8.4.0`.
