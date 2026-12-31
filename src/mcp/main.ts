import process from "node:process";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MCP_HOSTED_MODEL_WARNING, MCP_UNTRUSTED_DATA_WARNING } from "../contracts/index.ts";
import { createDayspliceMcpApiClient } from "./apiClient.ts";
import { resolveMcpServerConfig } from "./config.ts";
import { createDayspliceMcpServer } from "./server.ts";

const STDIO_MAX_BUFFER_BYTES = 1_048_576;

async function main(): Promise<void> {
  const config = resolveMcpServerConfig();
  const apiClient = createDayspliceMcpApiClient({
    serviceUrl: config.serviceUrl,
    token: config.token,
    requestTimeoutMs: config.requestTimeoutMs,
  });
  const server = createDayspliceMcpServer({
    apiClient,
    serverVersion: config.serverVersion,
    allowWriteProposals: config.allowWriteProposals,
  });

  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: STDIO_MAX_BUFFER_BYTES,
  });

  const modeLabel = config.allowWriteProposals
    ? "propose-writes (UI approval required)"
    : "read-only";

  // Always write startup notices strictly to stderr so stdout carries only MCP JSON-RPC frames
  process.stderr.write(
    `Daysplice MCP server v${config.serverVersion} (${modeLabel}) ready over stdio targeting ${config.serviceUrl}. ${MCP_HOSTED_MODEL_WARNING} ${MCP_UNTRUSTED_DATA_WARNING}\n`,
  );

  await server.connect(transport);

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Failed to start Daysplice MCP server.";
  process.stderr.write(`Daysplice MCP startup error: ${message}\n`);
  process.exit(1);
});
