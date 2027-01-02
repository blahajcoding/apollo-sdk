#!/usr/bin/env node
import {
  ApolloClient,
  DEFAULT_APOLLO_BASE_URL,
  runGooglePkceFlow,
} from "@blahajcoding/apollo-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createApolloHttpServer } from "./http-server.js";
import { registerApolloReadTools, registerApolloTools } from "./tools.js";
import { sharedWriteRateLimiter } from "./rate-limit.js";

async function resolveSessionToken(baseUrl: string): Promise<string> {
  const envToken = process.env.APOLLO_SESSION_TOKEN?.trim();
  if (envToken) {
    return envToken;
  }

  const wantsGoogleLogin =
    process.argv.includes("--login") || process.env.APOLLO_GOOGLE_AUTH === "1";

  if (wantsGoogleLogin) {
    const mode = process.argv.includes("--loopback") ? "loopback" : "custom-scheme";
    const { sessionToken } = await runGooglePkceFlow({ baseUrl, mode });
    return sessionToken;
  }

  throw new Error(
    "Missing APOLLO_SESSION_TOKEN environment variable. " +
      "Set APOLLO_SESSION_TOKEN or run with --login (or APOLLO_GOOGLE_AUTH=1) to complete Google PKCE sign-in.",
  );
}

function buildMcpServer(client: ApolloClient, readOnly: boolean): McpServer {
  const server = new McpServer({
    name: "apollo-social",
    version: "0.5.0",
  });
  if (readOnly) {
    registerApolloReadTools(server, client);
  } else {
    registerApolloTools(server, client);
  }
  return server;
}

async function main(): Promise<void> {
  const baseUrl = process.env.APOLLO_API_BASE_URL?.trim() || DEFAULT_APOLLO_BASE_URL;

  // Standalone login helper mode: prints the obtained token and exits without starting MCP
  if (process.argv.includes("--login-only")) {
    const mode = process.argv.includes("--loopback") ? "loopback" : "custom-scheme";
    const { sessionToken } = await runGooglePkceFlow({ baseUrl, mode });
    process.stdout.write(`APOLLO_SESSION_TOKEN=${sessionToken}\n`);
    return;
  }

  const token = await resolveSessionToken(baseUrl);
  const client = new ApolloClient({ token, baseUrl });
  // Read and validate rate-limit configuration once for the whole process.
  sharedWriteRateLimiter();
  const readOnly = process.argv.includes("--read-only") || process.env.APOLLO_READ_ONLY === "1";
  const httpMode = process.argv.includes("--http") || process.env.APOLLO_MCP_HTTP === "1";

  if (httpMode) {
    const host = process.env.APOLLO_MCP_HOST?.trim() || "0.0.0.0";
    const portRaw = process.env.APOLLO_MCP_PORT?.trim() || "8765";
    const port = Number.parseInt(portRaw, 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid APOLLO_MCP_PORT: ${portRaw}`);
    }
    const mcpPath = process.env.APOLLO_MCP_PATH?.trim() || "/mcp";
    const authToken = process.env.APOLLO_MCP_AUTH_TOKEN?.trim() || undefined;

    const handle = createApolloHttpServer({
      createMcpServer: () => buildMcpServer(client, readOnly),
      path: mcpPath,
      authToken,
    });

    await new Promise<void>((resolve, reject) => {
      handle.server.once("error", reject);
      handle.server.listen(port, host, () => resolve());
    });

    process.stderr.write(
      `[apollo-mcp] Streamable HTTP listening on http://${host}:${port}${mcpPath} ` +
        `(mode=${readOnly ? "read-only" : "full"}, auth=${authToken ? "bearer" : "none"})\n`,
    );

    const shutdown = () => {
      process.stderr.write("[apollo-mcp] shutting down HTTP server...\n");
      handle
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  const server = buildMcpServer(client, readOnly);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[apollo-mcp] fatal: ${msg}\n`);
  process.exit(1);
});
