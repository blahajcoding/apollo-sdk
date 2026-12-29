import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APOLLO_GOOGLE_CLIENT_ID,
  APOLLO_GOOGLE_CUSTOM_REDIRECT_URI,
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  generatePkcePair,
  loginWithGoogleIdToken,
  parseOAuthCallbackInput,
  runGooglePkceFlow,
  type FetchLike,
} from "../src/index.js";

describe("googleAuth helpers (offline)", () => {
  it("generates an RFC 7636 S256 PKCE pair", () => {
    const pkce = generatePkcePair();
    assert.equal(pkce.codeChallengeMethod, "S256");
    assert.ok(pkce.codeVerifier.length >= 43);
    assert.ok(!pkce.codeChallenge.includes("+"));
    assert.ok(!pkce.codeChallenge.includes("/"));
    assert.ok(!pkce.codeChallenge.includes("="));
  });

  it("builds the exact Google OAuth authorization URL", () => {
    const urlStr = buildGoogleAuthUrl({
      redirectUri: APOLLO_GOOGLE_CUSTOM_REDIRECT_URI,
      state: "st-123",
      nonce: "nonce-456",
      codeChallenge: "chal-789",
    });
    const url = new URL(urlStr);
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(url.searchParams.get("client_id"), APOLLO_GOOGLE_CLIENT_ID);
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("redirect_uri"), APOLLO_GOOGLE_CUSTOM_REDIRECT_URI);
    assert.equal(url.searchParams.get("scope"), "openid");
    assert.equal(url.searchParams.get("state"), "st-123");
    assert.equal(url.searchParams.get("nonce"), "nonce-456");
    assert.equal(url.searchParams.get("code_challenge"), "chal-789");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  });

  it("parses custom-scheme callback URL and rejects mismatched state", () => {
    const parsed = parseOAuthCallbackInput(
      `${APOLLO_GOOGLE_CUSTOM_REDIRECT_URI}?state=ok-state&code=abc-code&scope=openid`,
      "ok-state",
    );
    assert.equal(parsed.code, "abc-code");

    assert.throws(() =>
      parseOAuthCallbackInput(
        `${APOLLO_GOOGLE_CUSTOM_REDIRECT_URI}?state=wrong&code=abc-code`,
        "ok-state",
      ),
    );
  });

  it("exchanges code for id_token and logs into Apollo POST /login (mocked fetch)", async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://oauth2.googleapis.com/token") {
        assert.equal(init?.method, "POST");
        const params = new URLSearchParams(String(init?.body ?? ""));
        assert.equal(params.get("grant_type"), "authorization_code");
        assert.equal(params.get("client_id"), APOLLO_GOOGLE_CLIENT_ID);
        assert.equal(params.get("code"), "auth-code-1");
        assert.equal(params.get("code_verifier"), "verifier-1");
        return new Response(JSON.stringify({ id_token: "google.jwt.token" }), { status: 200 });
      }
      if (url.endsWith("/login")) {
        assert.equal(init?.method, "POST");
        assert.deepEqual(JSON.parse(String(init?.body ?? "{}")), {
          provider: "google",
          token: "google.jwt.token",
        });
        return new Response(JSON.stringify({ token: "apollo-session-tok" }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const gTokens = await exchangeGoogleCode({
      code: "auth-code-1",
      codeVerifier: "verifier-1",
      redirectUri: APOLLO_GOOGLE_CUSTOM_REDIRECT_URI,
      fetch: mockFetch,
    });
    assert.equal(gTokens.idToken, "google.jwt.token");

    const apollo = await loginWithGoogleIdToken({
      idToken: gTokens.idToken,
      fetch: mockFetch,
    });
    assert.equal(apollo.token, "apollo-session-tok");
  });

  it("refuses to run interactive runGooglePkceFlow inside test environments", async () => {
    await assert.rejects(() => runGooglePkceFlow(), /disabled in test environments/);
  });
});
