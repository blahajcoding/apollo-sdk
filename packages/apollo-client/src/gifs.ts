export interface GifItem {
  /** Value to pass as `gifID` in `sendMessage`. */
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  source: "noto" | "giphy";
  emoji?: string;
}

export interface SearchGifsOptions {
  /** Giphy API key. Falls back to `process.env.GIPHY_API_KEY`. Never embedded in the SDK. */
  apiKey?: string;
  /** Maximum results to return (default 20, max 50). */
  limit?: number;
  /** Source filter: "auto" (Giphy if key is configured, plus Noto matches), "giphy", or "noto". */
  source?: "auto" | "giphy" | "noto";
  /** Optional custom fetch implementation for tests. */
  fetch?: typeof globalThis.fetch;
}

const NOTO_BASE = "https://fonts.gstatic.com/s/e/notoemoji/latest/";

/** Built-in animated Noto emoji GIFs supported natively by Apollo (`gifID: "noto:<hex>"`). */
export const NOTO_EMOJI_GIFS: readonly { id: string; emoji: string; keywords: string }[] = [
  { id: "noto:1f525", emoji: "🔥", keywords: "fire lit hot flame" },
  { id: "noto:1f602", emoji: "😂", keywords: "joy laugh lol crying" },
  { id: "noto:1f62d", emoji: "😭", keywords: "cry sob sad tears" },
  { id: "noto:2764", emoji: "❤️", keywords: "heart love red" },
  { id: "noto:1f389", emoji: "🎉", keywords: "party tada celebrate confetti" },
  { id: "noto:1f44d", emoji: "👍", keywords: "thumbs up ok yes" },
  { id: "noto:1f44f", emoji: "👏", keywords: "clap applause bravo" },
  { id: "noto:1f60d", emoji: "😍", keywords: "heart eyes love" },
  { id: "noto:1f92f", emoji: "🤯", keywords: "mind blown explode shocked" },
  { id: "noto:1f60e", emoji: "😎", keywords: "cool sunglasses" },
  { id: "noto:1f914", emoji: "🤔", keywords: "think hmm" },
  { id: "noto:1f64f", emoji: "🙏", keywords: "pray please thanks" },
  { id: "noto:1f480", emoji: "💀", keywords: "skull dead rip" },
  { id: "noto:1f973", emoji: "🥳", keywords: "party face birthday" },
  { id: "noto:1f381", emoji: "🎁", keywords: "present gift birthday" },
  { id: "noto:2728", emoji: "✨", keywords: "sparkles stars magic" },
  { id: "noto:1f4af", emoji: "💯", keywords: "100 hundred perfect" },
  { id: "noto:1f440", emoji: "👀", keywords: "eyes look" },
  { id: "noto:1f680", emoji: "🚀", keywords: "rocket launch space" },
  { id: "noto:1f31f", emoji: "🌟", keywords: "star glow" },
];

function notoToItem(entry: (typeof NOTO_EMOJI_GIFS)[number]): GifItem {
  const code = entry.id.slice("noto:".length);
  const url = NOTO_BASE + code + "/512.gif";
  return {
    id: entry.id,
    title: entry.keywords.split(" ")[0]!,
    url,
    previewUrl: url,
    source: "noto",
    emoji: entry.emoji,
  };
}

/**
 * Search GIFs for `sendMessage({ gifID })`.
 * Uses Giphy when an API key is provided via `options.apiKey` or `GIPHY_API_KEY`,
 * and also supports Apollo's built-in animated Noto emoji GIFs (`noto:<hex>`) without any key.
 */
export async function searchGifs(query = "", options: SearchGifsOptions = {}): Promise<GifItem[]> {
  const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)));
  const source = options.source ?? "auto";
  const q = query.trim().toLowerCase();
  const apiKey = (options.apiKey ?? process.env.GIPHY_API_KEY ?? "").trim();

  if (source === "giphy" && !apiKey) {
    throw new Error("Giphy search requires options.apiKey or the GIPHY_API_KEY environment variable.");
  }

  const results: GifItem[] = [];

  if (source === "noto" || (source === "auto" && !apiKey)) {
    const matched = q
      ? NOTO_EMOJI_GIFS.filter((e) => e.keywords.includes(q) || e.emoji === q || e.id.includes(q))
      : NOTO_EMOJI_GIFS;
    return matched.slice(0, limit).map(notoToItem);
  }

  if (apiKey && (source === "giphy" || source === "auto")) {
    const endpoint = q
      ? "https://api.giphy.com/v1/gifs/search"
      : "https://api.giphy.com/v1/gifs/trending";
    const params = new URLSearchParams({
      api_key: apiKey,
      limit: String(limit),
      rating: "pg-13",
    });
    if (q) params.set("q", q);
    const fetchFn = options.fetch ?? globalThis.fetch;
    const res = await fetchFn(endpoint + "?" + params.toString(), {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error("Giphy request failed with HTTP " + res.status + ".");
    }
    const json = (await res.json()) as {
      data?: Array<{
        id?: string;
        title?: string;
        images?: {
          fixed_width?: { url?: string };
          original?: { url?: string };
        };
      }>;
    };
    for (const item of json.data ?? []) {
      if (!item.id) continue;
      const url = item.images?.original?.url ?? "https://giphy.com/gifs/" + item.id;
      const previewUrl = item.images?.fixed_width?.url ?? url;
      results.push({
        id: item.id,
        title: item.title ?? "",
        url,
        previewUrl,
        source: "giphy",
      });
    }
  }

  return results.slice(0, limit);
}
