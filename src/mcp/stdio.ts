import process from "node:process";
import type { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MCP_HOSTED_MODEL_WARNING, MCP_UNTRUSTED_DATA_WARNING } from "../contracts/index.ts";
import { createDayspliceMcpApiClient } from "./apiClient.ts";
import { resolveMcpServerConfig, type McpServerConfigOverrides } from "./config.ts";
import { createDayspliceMcpServer } from "./server.ts";

const STDIO_MAX_BUFFER_BYTES = 1_048_576;
const SHUTDOWN_TIMEOUT_MS = 5_000;

export interface RunMcpStdioOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly argv?: readonly string[];
  readonly cwd?: string;
  readonly stdin?: Readable;
  readonly stdout?: Writable;
  readonly writeStderr?: (text: string) => void;
}

export async function runMcpStdioServer(
  overrides: McpServerConfigOverrides = {},
  options: RunMcpStdioOptions = {},
): Promise<number> {
  const env = options.env ?? process.env;
  const argv = options.argv ?? process.argv.slice(2);
  const cwd = options.cwd ?? process.cwd();
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const writeStderr =
    options.writeStderr ??
    ((text: string) => {
      process.stderr.write(text);
    });

  const config = resolveMcpServerConfig(overrides, env, argv, cwd);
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

  const transport = new StdioServerTransport(stdin, stdout, {
    maxBufferSize: STDIO_MAX_BUFFER_BYTES,
  });

  let resolveExit: ((code: number) => void) | null = null;
  const exitPromise = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });

  let settled = false;
  let closing = false;
  let onSigint: (() => void) | null = null;
  let onSigterm: (() => void) | null = null;
  let onStdinClose: (() => void) | null = null;

  const cleanup = (): void => {
    if (onSigint !== null) {
      process.off("SIGINT", onSigint);
    }
    if (onSigterm !== null) {
      process.off("SIGTERM", onSigterm);
    }
    if (onStdinClose !== null) {
      stdin.off("end", onStdinClose);
      stdin.off("close", onStdinClose);
    }
  };

  const finish = (code: number): void => {
    if (!settled) {
      settled = true;
      cleanup();
      resolveExit?.(code);
    }
  };

  // Register onclose BEFORE server.connect(transport) so MCP SDK Protocol.connect chains
  // its own _onclose() cleanup (aborting in-flight requests and clearing timers) alongside ours.
  transport.onclose = () => {
    finish(0);
  };

  const modeLabel = config.allowWriteProposals
    ? "propose-writes (UI approval required)"
    : "read-only";

  // Always write startup notices strictly to stderr so stdout carries only MCP JSON-RPC frames
  writeStderr(
    `Daysplice MCP server v${config.serverVersion} (${modeLabel}) ready over stdio targeting ${config.serviceUrl}. ${MCP_HOSTED_MODEL_WARNING} ${MCP_UNTRUSTED_DATA_WARNING}\n`,
  );

  await server.connect(transport);

  const shutdown = async (): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    const forceTimer = setTimeout(() => {
      finish(0);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();
    try {
      await server.close();
    } catch {
      // Ignore transport close errors during shutdown
    } finally {
      clearTimeout(forceTimer);
      finish(0);
    }
  };

  onSigint = () => {
    void shutdown();
  };
  onSigterm = () => {
    void shutdown();
  };
  onStdinClose = () => {
    void shutdown();
  };

  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  stdin.on("end", onStdinClose);
  stdin.on("close", onStdinClose);

  // Handle stdin already ended/destroyed before listener attachment
  if (stdin.readableEnded || stdin.destroyed) {
    void shutdown();
  }

  return exitPromise;
}
