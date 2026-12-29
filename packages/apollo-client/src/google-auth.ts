import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { ApolloClient } from "./client.js";
import { DEFAULT_APOLLO_BASE_URL, type FetchLike, isRecord } from "./http.js";

/** Public Google OAuth 2.0 client ID embedded in Friends.app/Info.plist (not a secret). */
export const APOLLO_GOOGLE_CLIENT_ID =
  "1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c.apps.googleusercontent.com";

export const APOLLO_GOOGLE_REDIRECT_SCHEME =
  "com.googleusercontent.apps.1068194228517-g7qk7nnfs00cnlccts1va4rjhmn50h7c";

export const APOLLO_GOOGLE_CUSTOM_REDIRECT_URI = `${APOLLO_GOOGLE_REDIRECT_SCHEME}:/oauthredirect`;
export const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const APOLLO_GOOGLE_SCOPE = "openid";

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

export interface GoogleAuthUrlParams {
  clientId?: string;
  redirectUri: string;
  state: string;
  nonce?: string;
  codeChallenge: string;
  scope?: string;
}

export interface ExchangeGoogleCodeOptions {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId?: string;
  fetch?: FetchLike;
}

export interface GoogleTokenResult {
  idToken: string;
  accessToken?: string;
  expiresIn?: number;
}

export interface RunGooglePkceFlowOptions {
  /**
   * "custom-scheme" uses Apollo's iOS redirect URI (guaranteed accepted by Google's iOS client;
   * user pastes back the redirected URL or auth code).
   * "loopback" starts a temporary http://127.0.0.1:<port>/oauthredirect listener.
   */
  mode?: "custom-scheme" | "loopback";
  baseUrl?: string;
  clientId?: string;
  /** Skip POST /challenge if you want to generate a local nonce instead. */
  useServerChallenge?: boolean;
  fetch?: FetchLike;
  onAuthUrl?: (url: string) => void;
  /** Guard override — interactive auth refuses to run in test environments by default. */
  allowInTests?: boolean;
}

export function isTestEnvironment(): boolean {
  return Boolean(
    process.env.NODE_ENV === "test" ||
      process.env.NODE_TEST_CONTEXT ||
      process.env.VITEST ||
      process.env.JEST_WORKER_ID,
  );
}

/** Generate an RFC 7636 S256 PKCE verifier/challenge pair matching FUN_100581a94. */
export function generatePkcePair(): PkcePair {
  const codeVerifier = `${randomUUID()}${randomUUID()}`;
  const digest = createHash("sha256").update(codeVerifier, "utf8").digest("base64");
  const codeChallenge = digest.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

/** Build the Google OAuth 2.0 authorization URL with the exact 8 params from FUN_100581a94. */
export function buildGoogleAuthUrl(params: GoogleAuthUrlParams): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", params.clientId ?? APOLLO_GOOGLE_CLIENT_ID);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", params.scope ?? APOLLO_GOOGLE_SCOPE);
  url.searchParams.set("state", params.state);
  if (params.nonce) {
    url.searchParams.set("nonce", params.nonce);
  }
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/** Parse either a full callback URL or a raw authorization code, validating state when present. */
export function parseOAuthCallbackInput(
  input: string,
  expectedState: string,
): { code: string; state: string | null } {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Empty OAuth callback input.");
  }

  if (trimmed.includes("://") || trimmed.includes(":/oauthredirect") || trimmed.includes("?")) {
    const queryIndex = trimmed.indexOf("?");
    if (queryIndex === -1) {
      throw new Error("Callback URL does not contain a query string.");
    }
    const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
    const error = params.get("error");
    if (error) {
      throw new Error(`Google OAuth returned error: ${error}`);
    }
    const state = params.get("state");
    if (state !== null && state !== expectedState) {
      throw new Error("OAuth state mismatch — aborting login.");
    }
    const code = params.get("code");
    if (!code) {
      throw new Error("Callback URL did not contain a 'code' parameter.");
    }
    return { code, state };
  }

  // Raw authorization code pasted directly
  return { code: trimmed, state: null };
}

/** Exchange an authorization code at https://oauth2.googleapis.com/token for a Google id_token. */
export async function exchangeGoogleCode(
  options: ExchangeGoogleCodeOptions,
): Promise<GoogleTokenResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const form = new URLSearchParams({
    code: options.code,
    client_id: options.clientId ?? APOLLO_GOOGLE_CLIENT_ID,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
    grant_type: "authorization_code",
  });

  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  });

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    parsed = text;
  }

  if (!response.ok || !isRecord(parsed) || typeof parsed.id_token !== "string") {
    const detail =
      isRecord(parsed) && typeof parsed.error_description === "string"
        ? parsed.error_description
        : isRecord(parsed) && typeof parsed.error === "string"
          ? parsed.error
          : `HTTP ${response.status}`;
    throw new Error(`Google token exchange failed: ${detail}`);
  }

  return {
    idToken: parsed.id_token,
    accessToken: typeof parsed.access_token === "string" ? parsed.access_token : undefined,
    expiresIn: typeof parsed.expires_in === "number" ? parsed.expires_in : undefined,
  };
}

/** Exchange a Google id_token for an Apollo session Bearer token via POST /login. */
export async function loginWithGoogleIdToken(options: {
  idToken: string;
  baseUrl?: string;
  fetch?: FetchLike;
}): Promise<{ token: string }> {
  const client = new ApolloClient({
    baseUrl: options.baseUrl ?? DEFAULT_APOLLO_BASE_URL,
    fetch: options.fetch,
  });
  const reply = await client.login({
    provider: "google",
    token: options.idToken,
  });
  return { token: reply.token };
}

async function waitForLoopbackCode(
  expectedState: string,
  onListen: (redirectUri: string) => void,
  timeoutMs = 300_000,
): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = req.url ?? "/";
      if (!reqUrl.startsWith("/oauthredirect")) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }

      try {
        const parsed = parseOAuthCallbackInput(reqUrl, expectedState);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<h1>Apollo sign-in complete</h1><p>You can close this tab and return to your terminal.</p>");
        clearTimeout(timer);
        server.close();
        resolve({ code: parsed.code, redirectUri });
      } catch (err) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end(err instanceof Error ? err.message : "OAuth error");
        clearTimeout(timer);
        server.close();
        reject(err);
      }
    });

    let redirectUri = "";
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for Google OAuth loopback callback."));
    }, timeoutMs);

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        clearTimeout(timer);
        server.close();
        reject(new Error("Failed to bind loopback OAuth callback server."));
        return;
      }
      redirectUri = `http://127.0.0.1:${addr.port}/oauthredirect`;
      onListen(redirectUri);
    });
  });
}

/**
 * Interactive Google OAuth 2.0 PKCE flow -> Google id_token -> Apollo POST /login.
 * Guarded so it never executes automatically during test runs.
 */
export async function runGooglePkceFlow(
  options: RunGooglePkceFlowOptions = {},
): Promise<{ sessionToken: string; idToken: string }> {
  if (isTestEnvironment() && !options.allowInTests) {
    throw new Error(
      "runGooglePkceFlow is disabled in test environments to prevent live network/interactive calls.",
    );
  }

  const baseUrl = options.baseUrl ?? DEFAULT_APOLLO_BASE_URL;
  const clientId = options.clientId ?? APOLLO_GOOGLE_CLIENT_ID;
  const mode = options.mode ?? "custom-scheme";
  const pkce = generatePkcePair();
  const state = randomUUID();

  let nonce: string;
  if (options.useServerChallenge ?? true) {
    const anonClient = new ApolloClient({ baseUrl, fetch: options.fetch });
    const challenge = await anonClient.createChallenge();
    nonce = challenge.nonce;
  } else {
    nonce = randomUUID();
  }

  let code: string;
  let redirectUri: string;

  if (mode === "loopback") {
    const result = await waitForLoopbackCode(state, (uri) => {
      const authUrl = buildGoogleAuthUrl({
        clientId,
        redirectUri: uri,
        state,
        nonce,
        codeChallenge: pkce.codeChallenge,
      });
      if (options.onAuthUrl) {
        options.onAuthUrl(authUrl);
      } else {
        process.stderr.write(`\nOpen this URL to sign in with Google:\n${authUrl}\n\n`);
      }
    });
    code = result.code;
    redirectUri = result.redirectUri;
  } else {
    redirectUri = APOLLO_GOOGLE_CUSTOM_REDIRECT_URI;
    const authUrl = buildGoogleAuthUrl({
      clientId,
      redirectUri,
      state,
      nonce,
      codeChallenge: pkce.codeChallenge,
    });
    if (options.onAuthUrl) {
      options.onAuthUrl(authUrl);
    } else {
      process.stderr.write(
        `\nOpen this URL in your browser to sign in with Google:\n${authUrl}\n\n` +
          `After signing in, your browser will redirect to ${APOLLO_GOOGLE_REDIRECT_SCHEME}:/oauthredirect?code=...\n` +
          `Copy that redirect URL (or just the 'code' query value) from DevTools / address bar.\n\n`,
      );
    }
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await rl.question("Paste callback URL or authorization code: ");
      const parsed = parseOAuthCallbackInput(answer, state);
      code = parsed.code;
    } finally {
      rl.close();
    }
  }

  const googleTokens = await exchangeGoogleCode({
    code,
    codeVerifier: pkce.codeVerifier,
    redirectUri,
    clientId,
    fetch: options.fetch,
  });

  const apolloLogin = await loginWithGoogleIdToken({
    idToken: googleTokens.idToken,
    baseUrl,
    fetch: options.fetch,
  });

  return {
    sessionToken: apolloLogin.token,
    idToken: googleTokens.idToken,
  };
}
