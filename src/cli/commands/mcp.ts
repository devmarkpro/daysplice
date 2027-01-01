import fs from "node:fs";
import path from "node:path";
import { agentIds, connectionGuide } from "../../shared/mcpSetup.ts";
import {
  CONTRACT_VERSION,
  MCP_HOSTED_MODEL_WARNING,
  MCP_SENSITIVE_READ_SCOPES,
} from "../../contracts/index.ts";
import { assertLoopbackServiceUrl, runMcpStdioServer } from "../../mcp/index.ts";
import { getPackageVersion } from "../../server/config.ts";
import {
  CliUsageError,
  getBooleanOption,
  getIntOption,
  getStringOption,
  nonEmptyString,
  resolveCommandDataPaths,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";
import {
  commitMcpTokenRegistration,
  createScopedMcpTokenEntry,
  prepareMcpTokenRegistration,
  validateTokenCreateInput,
  withConfigRegistrationLock,
  writeOwnerOnlyTokenFile,
  type PreparedConfigRegistration,
} from "../tokenProvisioning.ts";

export function runMcpSetupCommand(agent: string | undefined, options: Readonly<Record<string, ParsedOptionValue>>, io: CliIo) {
  const guides = agentIds.filter((id) => !agent || id === agent).map(connectionGuide);
  if (!guides.length) throw new CliUsageError("Choose claude, codex, agy or opencode.");
  const instructions = "Replace /absolute/path/to with a private directory. Register once, restart daysplice serve, then configure your agent. AI results and proposals are off by default.";
  io.writeStdout(getBooleanOption(options, "json") ? `${JSON.stringify({ instructions, guides })}\n` :
    [instructions, ...guides.map((g) => `${g.agent} (${g.scopes.join(", ")})\n${g.register}\n${g.snippet}`)].join("\n\n") + "\n");
  return 0;
}

export async function runMcpServeCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  rawArgv: readonly string[],
  io: CliIo,
): Promise<number> {
  if (getBooleanOption(options, "json")) {
    throw new CliUsageError(
      'Option "--json" cannot be used with "daysplice mcp serve" because stdout is reserved exclusively for MCP JSON-RPC frames.',
    );
  }

  const serviceUrl = nonEmptyString(getStringOption(options, "url"));
  const tokenFilePath = nonEmptyString(getStringOption(options, "token-file"));
  const timeoutMs = getIntOption(options, "timeout");
  const allowWriteProposals = getBooleanOption(options, "allow-write-proposals");

  const effectiveUrl = serviceUrl ?? nonEmptyString(io.env["DAYSPLICE_URL"]);
  if (effectiveUrl !== undefined) {
    try {
      assertLoopbackServiceUrl(effectiveUrl);
    } catch (error: unknown) {
      throw new CliUsageError(error instanceof Error ? error.message : String(error));
    }
  }

  return runMcpStdioServer(
    {
      ...(serviceUrl !== undefined ? { serviceUrl } : {}),
      ...(tokenFilePath !== undefined ? { tokenFilePath } : {}),
      ...(timeoutMs !== undefined ? { requestTimeoutMs: timeoutMs } : {}),
      ...(allowWriteProposals ? { allowWriteProposals: true } : {}),
      serverVersion: getPackageVersion(),
    },
    {
      env: io.env,
      argv: rawArgv,
      cwd: io.cwd,
      writeStderr: io.writeStderr,
    },
  );
}

function normalizePathForEquality(targetPath: string, platform: NodeJS.Platform): string {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  let resolvedDir = dir;
  try {
    resolvedDir = fs.realpathSync(dir);
  } catch {
    // Keep lexical parent path when directory does not exist yet
  }
  const combined = path.join(resolvedDir, base);
  return platform === "darwin" || platform === "win32" ? combined.toLowerCase() : combined;
}

export function runMcpTokenCreateCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): number {
  const jsonOutput = getBooleanOption(options, "json");
  const registerFlag = getBooleanOption(options, "register");
  const writeTokenFilePath = nonEmptyString(getStringOption(options, "write-token-file"));

  const validated = validateTokenCreateInput({
    id: nonEmptyString(getStringOption(options, "id")),
    label: nonEmptyString(getStringOption(options, "label")),
    rawScopes: nonEmptyString(getStringOption(options, "scopes")),
    expiresAt: nonEmptyString(getStringOption(options, "expires")),
  });

  const { token, entry } = createScopedMcpTokenEntry(validated);

  let savedTokenFilePath: string | null = null;
  let finalRegistration: PreparedConfigRegistration | null = null;

  if (registerFlag) {
    const { inspected } = resolveCommandDataPaths(options, io);
    if (inspected.dataDirIsSymlink) {
      throw new Error(`Data directory "${inspected.dataDir}" must not be a symbolic link.`);
    }
    if (inspected.configIsSymlink) {
      throw new Error(`Local config file "${inspected.configPath}" must not be a symbolic link.`);
    }

    if (writeTokenFilePath !== undefined) {
      const resolvedTokenPath = path.resolve(io.cwd, writeTokenFilePath);
      if (
        normalizePathForEquality(resolvedTokenPath, io.platform) ===
        normalizePathForEquality(inspected.configPath, io.platform)
      ) {
        throw new CliUsageError(
          `Option "--write-token-file" ("${resolvedTokenPath}") must not be the same path as config.json ("${inspected.configPath}").`,
        );
      }
    }

    // Hold an exclusive cross-process lock across read -> validate -> token-write -> atomic config replace
    // so concurrent `mcp token create --register` runs never overwrite each other's tokens.
    const txResult = withConfigRegistrationLock(
      inspected.configPath,
      () => {
        const prepared = prepareMcpTokenRegistration({
          configPath: inspected.configPath,
          entry,
          platform: io.platform,
        });

        let createdTokenPath: string | null = null;
        if (writeTokenFilePath !== undefined) {
          createdTokenPath = writeOwnerOnlyTokenFile(writeTokenFilePath, token, {
            cwd: io.cwd,
            platform: io.platform,
          });
        }

        try {
          commitMcpTokenRegistration(prepared, { platform: io.platform });
          return { createdTokenPath, prepared };
        } catch (error: unknown) {
          // Roll back newly created token file so failed registration never leaves an orphan secret
          if (createdTokenPath !== null) {
            try {
              fs.unlinkSync(createdTokenPath);
            } catch {
              // Ignore rollback cleanup error
            }
          }
          throw error;
        }
      },
      { platform: io.platform },
    );
    savedTokenFilePath = txResult.createdTokenPath;
    finalRegistration = txResult.prepared;
  } else if (writeTokenFilePath !== undefined) {
    savedTokenFilePath = writeOwnerOnlyTokenFile(writeTokenFilePath, token, {
      cwd: io.cwd,
      platform: io.platform,
    });
  }

  if (jsonOutput) {
    const jsonPayload = {
      contractVersion: CONTRACT_VERSION,
      id: entry.id,
      label: entry.label,
      tokenSha256: entry.tokenSha256,
      scopes: entry.scopes,
      ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
      hasSensitiveScopes: validated.hasSensitiveScopes,
      hasWriteScopes: validated.hasWriteScopes,
      tokenWrittenToFile: savedTokenFilePath !== null,
      tokenFilePath: savedTokenFilePath,
      registered: finalRegistration !== null,
      configPath: finalRegistration?.configPath ?? null,
      ...(savedTokenFilePath === null ? { token } : {}),
    };
    io.writeStdout(`${JSON.stringify(jsonPayload, null, 2)}\n`);
    return 0;
  }

  const lines: string[] = [
    `Generated scoped local Daysplice MCP token "${entry.id}" (${validated.hasWriteScopes ? "read + UI-approved write proposals" : "read-only"}).`,
    "",
  ];

  if (savedTokenFilePath !== null) {
    lines.push(
      `Token secret saved (mode 0600, omitted from stdout): ${savedTokenFilePath}`,
      "",
    );
  } else {
    lines.push(
      "1. Save this secret token in an owner-only file (chmod 600) for --token-file / DAYSPLICE_MCP_TOKEN_FILE:",
      token,
      "",
    );
  }

  if (finalRegistration !== null) {
    lines.push(
      `Registered SHA-256 hash entry in owner-only config (mode 0600): ${finalRegistration.configPath}`,
      `Total configured MCP tokens: ${String(finalRegistration.totalTokenCount)}`,
      "Note: restart any running `daysplice serve` process so it loads the updated config.json.",
      "",
    );
  } else {
    const snippet = { mcpTokens: [entry] };
    lines.push(
      `${savedTokenFilePath !== null ? "1" : "2"}. Add this hash entry to your owner-only Daysplice config.json (chmod 600):`,
      JSON.stringify(snippet, null, 2),
      "",
    );
  }

  lines.push(`Granted scopes: ${entry.scopes.join(", ")}`);
  if (entry.expiresAt !== undefined) {
    lines.push(`Expires at:     ${entry.expiresAt}`);
  }
  if (!validated.hasSensitiveScopes) {
    lines.push(
      `Optional sensitive scopes (OFF by default): ${MCP_SENSITIVE_READ_SCOPES.join(", ")}`,
    );
  }
  if (validated.hasWriteScopes) {
    lines.push(
      "Write proposal reminder: start `daysplice mcp serve --allow-write-proposals`; all proposals still require human approval in the Daysplice UI.",
    );
  }
  lines.push(MCP_HOSTED_MODEL_WARNING, "");

  io.writeStdout(lines.join("\n"));
  return 0;
}
