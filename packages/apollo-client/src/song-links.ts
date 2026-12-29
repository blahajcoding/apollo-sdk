import { DEFAULT_USER_AGENT, type FetchLike } from "./http.js";

/**
 * Canonical Apollo Social Apple Music song link format recovered from SongLinks.swift:
 *   ^apple:[a-z]{2}:[1-9][0-9]{0,17}$
 * Example: "apple:us:1468058171"
 */
export const APPLE_SONG_LINK_REGEX = /^apple:[a-z]{2}:[1-9][0-9]{0,17}$/;

const ALLOWED_APPLE_MUSIC_HOSTS = new Set([
  "music.apple.com",
  "geo.music.apple.com",
  "embed.music.apple.com",
  "itunes.apple.com",
  "geo.itunes.apple.com",
]);

export interface ParsedAppleMusicSongLink {
  /** Canonical Apollo wire format: `apple:<country>:<trackId>`. */
  songLink: string;
  /** Two-letter lowercase storefront country code (e.g. "us", "gb"). */
  country: string;
  /** Numeric Apple Music / iTunes track ID. */
  trackId: string;
  /** Canonical web URL: `https://music.apple.com/<country>/song/<trackId>`. */
  appleMusicUrl: string;
}

export interface ResolvedAppleMusicSong extends ParsedAppleMusicSongLink {
  trackName?: string;
  artistName?: string;
}

function normalizeTrackId(raw: string): string | null {
  const cleaned = raw.trim().replace(/^id/i, "");
  return /^[1-9][0-9]{0,17}$/.test(cleaned) ? cleaned : null;
}

/**
 * Parse an Apple Music / iTunes song URL or canonical `apple:<cc>:<trackId>` string
 * into Apollo's canonical `songLink` format (`apple:<cc>:<trackId>`).
 *
 * Supported inputs:
 * - `apple:us:1468058171`
 * - `https://music.apple.com/us/song/cruel-summer/1468058171`
 * - `https://music.apple.com/gb/song/1468058171`
 * - `https://music.apple.com/us/album/lover/1468058165?i=1468058171`
 * - `https://itunes.apple.com/us/album/lover/1468058165?i=1468058171`
 */
export function parseAppleMusicSongLink(
  input: string,
  defaultCountry = "us",
): ParsedAppleMusicSongLink {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Empty Apple Music song link.");
  }

  const fallbackCountry = defaultCountry.trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(fallbackCountry)) {
    throw new Error(`Invalid default country code: ${defaultCountry}`);
  }

  if (APPLE_SONG_LINK_REGEX.test(trimmed)) {
    const [, country, trackId] = trimmed.split(":") as [string, string, string];
    return {
      songLink: trimmed,
      country,
      trackId,
      appleMusicUrl: `https://music.apple.com/${country}/song/${trackId}`,
    };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid Apple Music link "${trimmed}". Provide an Apple Music song URL (https://music.apple.com/...) or canonical apple:<cc>:<trackId>.`,
    );
  }

  if (!ALLOWED_APPLE_MUSIC_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(
      `Unsupported song link host "${url.hostname}". Expected music.apple.com or itunes.apple.com.`,
    );
  }

  const segments = url.pathname.split("/").filter(Boolean);
  let country = fallbackCountry;
  let startIdx = 0;
  if (segments.length > 0 && /^[a-z]{2}$/i.test(segments[0]!)) {
    country = segments[0]!.toLowerCase();
    startIdx = 1;
  }
  const rest = segments.slice(startIdx);

  // 1. Track query param ?i=<trackId> (used on album links, e.g. /us/album/slug/albumId?i=trackId)
  let trackId: string | null = null;
  const iParam = url.searchParams.get("i");
  if (iParam) {
    trackId = normalizeTrackId(iParam);
  }

  // 2. Direct /song/<slug?>/<trackId> path
  if (!trackId && rest[0]?.toLowerCase() === "song" && rest.length >= 2) {
    trackId = normalizeTrackId(rest[rest.length - 1]!);
  }

  if (!trackId) {
    if (rest[0]?.toLowerCase() === "album") {
      throw new Error(
        `Apple Music album URL is missing a track parameter (?i=<trackId>). Pass a direct song link (/song/<id>) or an album link with ?i=<trackId>.`,
      );
    }
    throw new Error(
      `Could not extract an Apple Music song track ID from "${trimmed}". Pass a /song/<id> URL, an /album/...?i=<trackId> URL, or apple:<cc>:<trackId>.`,
    );
  }

  const songLink = `apple:${country}:${trackId}`;
  if (!APPLE_SONG_LINK_REGEX.test(songLink)) {
    throw new Error(`Derived invalid songLink "${songLink}".`);
  }

  return {
    songLink,
    country,
    trackId,
    appleMusicUrl: `https://music.apple.com/${country}/song/${trackId}`,
  };
}

/**
 * Resolve an Apple Music link or canonical `apple:<cc>:<trackId>` via the public iTunes Lookup API
 * (the same endpoint used by the iOS app's SongLinks.swift: https://itunes.apple.com/lookup).
 */
export async function lookupAppleMusicSong(
  input: string,
  options: { fetch?: FetchLike; defaultCountry?: string; userAgent?: string } = {},
): Promise<ResolvedAppleMusicSong> {
  const parsed = parseAppleMusicSongLink(input, options.defaultCountry);
  const fetchImpl: FetchLike = options.fetch ?? globalThis.fetch;
  const lookupUrl = `https://itunes.apple.com/lookup?id=${encodeURIComponent(parsed.trackId)}&country=${encodeURIComponent(parsed.country)}&entity=song`;

  const res = await fetchImpl(lookupUrl, {
    method: "GET",
    headers: {
      "User-Agent": options.userAgent ?? DEFAULT_USER_AGENT,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`iTunes lookup failed with HTTP ${res.status} for ${parsed.songLink}.`);
  }

  const payload = (await res.json()) as {
    results?: Array<{ wrapperType?: string; kind?: string; trackId?: number; trackName?: string; artistName?: string }>;
  };
  const results = Array.isArray(payload.results) ? payload.results : [];
  const track =
    results.find((r) => r.wrapperType === "track" || r.kind === "song") ??
    results.find((r) => typeof r.trackName === "string");

  return {
    ...parsed,
    trackName: track?.trackName,
    artistName: track?.artistName,
  };
}
