export const DEFAULT_APOLLO_BASE_URL = "https://friends-mobile-api.asherdipps.chatgpt.site";
export const DEFAULT_USER_AGENT = "curl/8.4.0";
export const DEFAULT_TIMEOUT_MS = 18_000;
export const VIDEO_TIMEOUT_MS = 90_000;

export type FetchLike = typeof fetch;

export class ApolloApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly apiMessage: string | null;
  readonly body: unknown;

  constructor(input: { status: number; path: string; apiMessage: string | null; body: unknown }) {
    super(
      input.apiMessage
        ? `Apollo API error (${input.status} on ${input.path}): ${input.apiMessage}`
        : `Apollo API error (${input.status} on ${input.path})`,
    );
    this.name = "ApolloApiError";
    this.status = input.status;
    this.path = input.path;
    this.apiMessage = input.apiMessage;
    this.body = input.body;
  }
}

export interface HttpRequestOptions {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  requireAuth?: boolean;
  timeoutMs?: number;
}

export interface HttpResponse<T> {
  status: number;
  etag: string | null;
  data: T | null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function joinUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

export class ApolloHttpTransport {
  readonly baseUrl: string;
  private token: string | null;
  private readonly fetchImpl: FetchLike;
  private readonly defaultTimeoutMs: number;
  private readonly userAgent: string;

  constructor(options: {
    baseUrl?: string;
    token?: string | null;
    fetch?: FetchLike;
    timeoutMs?: number;
    userAgent?: string;
  }) {
    this.baseUrl = options.baseUrl ?? DEFAULT_APOLLO_BASE_URL;
    this.token = options.token ?? null;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  async request<T>(options: HttpRequestOptions): Promise<HttpResponse<T>> {
    const requireAuth = options.requireAuth ?? true;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.userAgent,
      ...options.headers,
    };

    if (requireAuth) {
      if (!this.token) {
        throw new Error("ApolloClient requires a session bearer token (set APOLLO_SESSION_TOKEN or pass token).");
      }
      headers.Authorization = `Bearer ${this.token}`;
    } else if (this.token && !headers.Authorization) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const timeoutMs =
      options.timeoutMs ?? (options.path.endsWith("/video") ? VIDEO_TIMEOUT_MS : this.defaultTimeoutMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = joinUrl(this.baseUrl, options.path);
      const response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        body: serializedBody,
        signal: controller.signal,
      });

      const etag = response.headers.get("ETag");

      if (response.status === 304) {
        return { status: 304, etag, data: null };
      }

      const rawText = await response.text();
      let parsed: unknown = null;
      if (rawText.length > 0) {
        try {
          parsed = JSON.parse(rawText) as unknown;
        } catch {
          parsed = rawText;
        }
      }

      if (!response.ok) {
        const apiMessage =
          isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : null;
        throw new ApolloApiError({
          status: response.status,
          path: options.path,
          apiMessage,
          body: parsed,
        });
      }

      return {
        status: response.status,
        etag,
        data: parsed as T,
      };
    } finally {
      clearTimeout(timer);
    }
  }
  /** GET a binary response without decoding or JSON-parsing a successful body. */
  async requestBinary(path: string): Promise<{ data: Uint8Array; contentType: string }> {
    if (!this.token) {
      throw new Error("ApolloClient requires a session bearer token (set APOLLO_SESSION_TOKEN or pass token).");
    }
    const controller = new AbortController();
    const timeoutMs = path.endsWith("/video") ? VIDEO_TIMEOUT_MS : this.defaultTimeoutMs;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(joinUrl(this.baseUrl, path), {
        method: "GET",
        headers: {
          Accept: "image/*, video/*, */*",
          "User-Agent": this.userAgent,
          Authorization: "Bearer " + this.token,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        const raw = await response.text();
        let parsed: unknown = raw.length > 0 ? raw : null;
        try {
          if (raw.length > 0) parsed = JSON.parse(raw);
        } catch {
          // Keep non-JSON error bodies as text.
        }
        throw new ApolloApiError({
          status: response.status,
          path,
          apiMessage: isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : null,
          body: parsed,
        });
      }
      return {
        data: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get("Content-Type") ?? "application/octet-stream",
      };
    } finally {
      clearTimeout(timer);
    }
  }


  /** POST and receive a binary response (used by POST /messages/{seq}/open for view-once photos). */
  async requestBinaryPost(path: string): Promise<{ data: Uint8Array; contentType: string }> {
    if (!this.token) {
      throw new Error("ApolloClient requires a session bearer token (set APOLLO_SESSION_TOKEN or pass token).");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.defaultTimeoutMs);
    try {
      const response = await this.fetchImpl(joinUrl(this.baseUrl, path), {
        method: "POST",
        headers: {
          Accept: "image/*, */*",
          "Cache-Control": "no-store",
          "User-Agent": this.userAgent,
          Authorization: "Bearer " + this.token,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        const raw = await response.text();
        let parsed: unknown = raw.length > 0 ? raw : null;
        try {
          if (raw.length > 0) parsed = JSON.parse(raw);
        } catch {
          // Keep non-JSON error bodies as text.
        }
        throw new ApolloApiError({
          status: response.status,
          path,
          apiMessage: isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : null,
          body: parsed,
        });
      }
      return {
        data: new Uint8Array(await response.arrayBuffer()),
        contentType: response.headers.get("Content-Type") ?? "application/octet-stream",
      };
    } finally {
      clearTimeout(timer);
    }
  }

}
