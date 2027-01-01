import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { z } from "zod";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_SENSITIVE_READ_SCOPES,
  MCP_WRITE_PROPOSAL_SCOPES,
  mcpScopeV1Schema,
  type McpScopeV1,
} from "../contracts/index.ts";
import {
  generateLocalMcpToken,
  mcpTokenConfigEntrySchema,
  normalizeMcpTokenConfigs,
  type McpTokenConfigInput,
} from "../server/auth/index.ts";
import {
  localConfigFileSchema,
  MAX_LOCAL_CONFIG_FILE_BYTES,
  parseLocalConfigFileJson,
  readOwnerOnlyFileUtf8,
} from "../server/config.ts";
import {
  commitOwnerOnlyConfigFile,
  ensureSafeParentDirectory,
  withConfigFileLock,
  writeNewOwnerOnlyFile,
} from "../server/configStore.ts";
import { CliUsageError } from "./context.ts";

export { ensureSafeParentDirectory };

export const DEFAULT_MCP_TOKEN_ID = "local-agent-readonly";
export const DEFAULT_MCP_TOKEN_LABEL = "Local MCP Client (read-only)";

const isoDatetimeWithOffsetSchema = z.iso.datetime({ offset: true });
const SENSITIVE_SCOPE_SET: ReadonlySet<string> = new Set(MCP_SENSITIVE_READ_SCOPES);
const WRITE_SCOPE_SET: ReadonlySet<string> = new Set(MCP_WRITE_PROPOSAL_SCOPES);

export interface ValidatedTokenCreateInput {
  readonly id: string;
  readonly label: string;
  readonly scopes: readonly McpScopeV1[];
  readonly expiresAt?: string;
  readonly hasSensitiveScopes: boolean;
  readonly hasWriteScopes: boolean;
}

export interface PreparedConfigRegistration {
  readonly configPath: string;
  readonly serializedJson: string;
  readonly totalTokenCount: number;
}

export function validateTokenCreateInput(input: {
  readonly id?: string | undefined;
  readonly label?: string | undefined;
  readonly rawScopes?: string | undefined;
  readonly expiresAt?: string | undefined;
  readonly now?: () => Date;
}): ValidatedTokenCreateInput {
  const idCandidate = input.id?.trim() ?? DEFAULT_MCP_TOKEN_ID;
  const parsedId = mcpTokenConfigEntrySchema.shape.id.safeParse(idCandidate);
  if (!parsedId.success) {
    throw new CliUsageError(
      `Invalid --id "${idCandidate}": must match /^[a-zA-Z0-9_-]{1,64}$/.`,
    );
  }

  const labelCandidate = input.label?.trim() ?? DEFAULT_MCP_TOKEN_LABEL;
  const parsedLabel = mcpTokenConfigEntrySchema.shape.label.safeParse(labelCandidate);
  if (!parsedLabel.success) {
    throw new CliUsageError("Invalid --label: must be 1 to 120 non-empty characters.");
  }

  let scopes: McpScopeV1[];
  if (input.rawScopes === undefined) {
    scopes = [...DEFAULT_MCP_READ_SCOPES];
  } else {
    const parts = input.rawScopes.split(",").map((part) => part.trim());
    if (parts.length === 0 || parts.some((part) => part.length === 0)) {
      throw new CliUsageError(
        "Invalid --scopes: expected a non-empty comma-separated list of MCP scopes.",
      );
    }
    const deduped: McpScopeV1[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      const parsedScope = mcpScopeV1Schema.safeParse(part);
      if (!parsedScope.success) {
        throw new CliUsageError(`Unknown MCP scope "${part}" in --scopes.`);
      }
      if (!seen.has(parsedScope.data)) {
        seen.add(parsedScope.data);
        deduped.push(parsedScope.data);
      }
    }
    scopes = deduped;
  }

  let expiresAt: string | undefined;
  if (input.expiresAt !== undefined) {
    const trimmedExpires = input.expiresAt.trim();
    const parsedExpires = isoDatetimeWithOffsetSchema.safeParse(trimmedExpires);
    if (!parsedExpires.success) {
      throw new CliUsageError(
        `Invalid --expires "${trimmedExpires}": expected an ISO-8601 datetime with timezone offset (e.g. 2027-01-31T23:59:59Z).`,
      );
    }
    const expiresMs = Date.parse(parsedExpires.data);
    const nowMs = (input.now ?? (() => new Date()))().getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      throw new CliUsageError(
        `Invalid --expires "${trimmedExpires}": expiry timestamp must be in the future.`,
      );
    }
    expiresAt = parsedExpires.data;
  }

  return {
    id: parsedId.data,
    label: parsedLabel.data,
    scopes,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    hasSensitiveScopes: scopes.some((scope) => SENSITIVE_SCOPE_SET.has(scope)),
    hasWriteScopes: scopes.some((scope) => WRITE_SCOPE_SET.has(scope)),
  };
}

function getErrnoCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { readonly code: unknown }).code)
    : "";
}

export function writeOwnerOnlyTokenFile(
  rawPath: string,
  token: string,
  options: { readonly cwd: string; readonly platform?: NodeJS.Platform },
): string {
  const platform = options.platform ?? process.platform;
  const resolvedPath = path.resolve(options.cwd, rawPath.trim());

  ensureSafeParentDirectory(resolvedPath, "Token file", { create: true, platform });

  // Provide an explicit message before atomic O_EXCL creation when the path already exists
  try {
    const existing = fs.lstatSync(resolvedPath);
    if (existing.isSymbolicLink()) {
      throw new Error(`Token file "${resolvedPath}" must not be a symbolic link.`);
    }
    throw new Error(
      `Token file "${resolvedPath}" already exists. Choose a new path or remove the existing file first.`,
    );
  } catch (error: unknown) {
    if (getErrnoCode(error) !== "ENOENT") {
      throw error;
    }
  }

  writeNewOwnerOnlyFile(resolvedPath, `${token}\n`, "Token file", platform);
  return resolvedPath;
}

export function withConfigRegistrationLock<T>(
  configPath: string,
  fn: () => T,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): T {
  return withConfigFileLock(configPath, fn, options);
}

export function prepareMcpTokenRegistration(options: {
  readonly configPath: string;
  readonly entry: McpTokenConfigInput;
  readonly platform?: NodeJS.Platform;
}): PreparedConfigRegistration {
  const { configPath, entry, platform } = options;

  // Never allow plaintext token secrets inside registered entries
  if (entry.token !== undefined || entry.tokenSha256 === undefined) {
    throw new Error("MCP config registration requires a SHA-256 tokenSha256 digest only.");
  }

  ensureSafeParentDirectory(configPath, "Config file", { create: false, platform });

  const rawText = readOwnerOnlyFileUtf8(
    configPath,
    "Local config file",
    MAX_LOCAL_CONFIG_FILE_BYTES,
    false,
  );

  let existingObject: Record<string, unknown> = {};
  let existingTokens: readonly McpTokenConfigInput[] = [];
  if (rawText !== null) {
    const validated = parseLocalConfigFileJson(rawText, configPath);
    existingObject = { ...validated };
    existingTokens = validated.mcpTokens ?? [];
  }

  const sanitizedEntry: McpTokenConfigInput = {
    id: entry.id,
    label: entry.label,
    tokenSha256: entry.tokenSha256,
    scopes: [...entry.scopes],
    ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
  };

  const nextTokens: readonly McpTokenConfigInput[] = [...existingTokens, sanitizedEntry];

  // Validates duplicate IDs, duplicate SHA-256 digests (including against legacy plaintext tokens), and max 32 cap
  normalizeMcpTokenConfigs(nextTokens);

  const nextConfig = {
    ...existingObject,
    mcpTokens: nextTokens,
  };

  // Re-validate serialized object against the exact strict server schema
  localConfigFileSchema.parse(nextConfig);

  return {
    configPath,
    serializedJson: `${JSON.stringify(nextConfig, null, 2)}\n`,
    totalTokenCount: nextTokens.length,
  };
}

export function commitMcpTokenRegistration(
  prepared: PreparedConfigRegistration,
  options: { readonly platform?: NodeJS.Platform } = {},
): void {
  commitOwnerOnlyConfigFile(prepared.configPath, prepared.serializedJson, options);
}

export function createScopedMcpTokenEntry(input: ValidatedTokenCreateInput): {
  readonly token: string;
  readonly entry: McpTokenConfigInput & { readonly tokenSha256: string };
} {
  const { token, tokenSha256 } = generateLocalMcpToken();
  return {
    token,
    entry: {
      id: input.id,
      label: input.label,
      tokenSha256,
      scopes: [...input.scopes],
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    },
  };
}
