import { randomUUID, timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

export interface ApolloHttpServerOptions {
  /** Factory creating a configured McpServer instance for each stateful HTTP session. */
  createMcpServer: () => McpServer;
  /** HTTP endpoint path for MCP Streamable HTTP (default: "/mcp"). */
  path?: string;
  /**
   * Optional static Bearer token. When set, every request to the MCP endpoint must include
   * `Authorization: Bearer <authToken>` or receive 401 Unauthorized.
   * When unset/empty, no bearer check is enforced (rely on private network isolation e.g. Tailscale).
   */
  authToken?: string;
  /** Max JSON request body size in bytes (default: 4 MiB). */
  maxBodyBytes?: number;
}

export interface ApolloHttpServerHandle {
  server: http.Server;
  /** Active MCP session count (for diagnostics/tests). */
  getSessionCount: () => number;
  /** Close all active sessions and stop the HTTP server. */
  close: () => Promise<void>;
}

interface SessionEntry {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function isAuthorized(req: IncomingMessage, expectedToken: string): boolean {
  const header = req.headers.authorization;
  if (typeof header !== "string") return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const provided = Buffer.from(match[1]!, "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function getHeaderSessionId(req: IncomingMessage): string | undefined {
  const raw = req.headers["mcp-session-id"];
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  if (Array.isArray(raw) && raw[0]?.trim()) return raw[0].trim();
  return undefined;
}

/**
 * Creates a Node.js HTTP server exposing Apollo Social MCP over the
 * MCP Streamable HTTP transport (GET/POST/DELETE on `path`, default `/mcp`).
 */
export function createApolloHttpServer(options: ApolloHttpServerOptions): ApolloHttpServerHandle {
  const mcpPath = options.path?.trim() || "/mcp";
  const authToken = options.authToken?.trim() || undefined;
  const maxBodyBytes = options.maxBodyBytes ?? 4 * 1024 * 1024;
  const sessions = new Map<string, SessionEntry>();

  const cleanupSession = (sid: string): void => {
    const entry = sessions.get(sid);
    if (!entry) return;
    sessions.delete(sid);
    entry.server.close().catch(() => {});
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");

      if (url.pathname === "/health" && req.method === "GET") {
        sendJson(res, 200, { ok: true, service: "apollo-social-mcp", sessions: sessions.size });
        return;
      }

      if (url.pathname !== mcpPath) {
        sendJson(res, 404, { error: "Not found" });
        return;
      }

      if (authToken && !isAuthorized(req, authToken)) {
        sendJson(
          res,
          401,
          { error: "Unauthorized" },
          { "WWW-Authenticate": 'Bearer realm="apollo-mcp"' },
        );
        return;
      }

      const method = req.method?.toUpperCase();
      const sessionId = getHeaderSessionId(req);

      if (method === "POST") {
        let body: unknown;
        try {
          body = await readJsonBody(req, maxBodyBytes);
        } catch (err) {
          const message = err instanceof Error ? err.message : "Bad request";
          const status = message.includes("too large") ? 413 : 400;
          sendJson(res, status, {
            jsonrpc: "2.0",
            error: { code: -32700, message },
            id: null,
          });
          return;
        }

        if (sessionId) {
          const existing = sessions.get(sessionId);
          if (!existing) {
            sendJson(res, 404, {
              jsonrpc: "2.0",
              error: { code: -32001, message: "Session not found" },
              id: null,
            });
            return;
          }
          await existing.transport.handleRequest(req, res, body);
          return;
        }

        if (!isInitializeRequest(body)) {
          sendJson(res, 400, {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Bad Request: No valid session ID provided" },
            id: null,
          });
          return;
        }

        const mcpServer = options.createMcpServer();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => {
            sessions.set(sid, { server: mcpServer, transport });
          },
          onsessionclosed: (sid) => {
            cleanupSession(sid);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) {
            cleanupSession(transport.sessionId);
          }
        };

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (method === "GET" || method === "DELETE") {
        if (!sessionId) {
          sendJson(res, 400, {
            jsonrpc: "2.0",
            error: { code: -32000, message: "Bad Request: Missing mcp-session-id header" },
            id: null,
          });
          return;
        }
        const existing = sessions.get(sessionId);
        if (!existing) {
          sendJson(res, 404, {
            jsonrpc: "2.0",
            error: { code: -32001, message: "Session not found" },
            id: null,
          });
          return;
        }
        await existing.transport.handleRequest(req, res);
        return;
      }

      sendJson(res, 405, { error: "Method Not Allowed" }, { Allow: "GET, POST, DELETE" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: "2.0",
          error: { code: -32603, message },
          id: null,
        });
      } else {
        res.end();
      }
    }
  });

  const close = async (): Promise<void> => {
    const entries = Array.from(sessions.values());
    sessions.clear();
    await Promise.allSettled(
      entries.map(async ({ server: s, transport }) => {
        await transport.close().catch(() => {});
        await s.close().catch(() => {});
      }),
    );
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  };

  return {
    server,
    getSessionCount: () => sessions.size,
    close,
  };
}
