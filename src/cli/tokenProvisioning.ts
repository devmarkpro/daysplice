import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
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
import { CliUsageError } from "./context.ts";

export const DEFAULT_MCP_TOKEN_ID = "local-agent-readonly";
export const DEFAULT_MCP_TOKEN_LABEL = "Local MCP Client (read-only)";

const isoDatetimeWithOffsetSchema = z.iso.datetime({ offset: true });
const SENSITIVE_SCOPE_SET: ReadonlySet<string> = new Set(MCP_SENSITIVE_READ_SCOPES);
const WRITE_SCOPE_SET: ReadonlySet<string> = new Set(MCP_WRITE_PROPOSAL_SCOPES);
const DARWIN_SYSTEM_ROOT_SYMLINKS = new Set(["/var", "/tmp", "/etc"]);
const LOCK_WAIT_INTERVAL_MS = 25;
const LOCK_MAX_WAIT_MS = 3_000;
const LOCK_WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4));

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

function isAllowedSystemRootSymlink(
  candidatePath: string,
  stat: fs.Stats,
  platform: NodeJS.Platform,
): boolean {
  return (
    platform === "darwin" &&
    DARWIN_SYSTEM_ROOT_SYMLINKS.has(candidatePath) &&
    stat.uid === 0
  );
}

/**
 * Inspects every existing ancestor directory of `targetFilePath` all the way to
 * filesystem root, rejecting symlinked ancestors (except macOS root-owned
 * compatibility links `/var`, `/tmp`, `/etc`), and optionally creates missing
 * child directory segments with owner-only `0o700` permissions.
 */
export function ensureSafeParentDirectory(
  targetFilePath: string,
  label: string,
  options: { readonly create: boolean; readonly platform?: NodeJS.Platform | undefined },
): void {
  const platform = options.platform ?? process.platform;
  const parentDir = path.dirname(targetFilePath);

  // Collect all path segments from parentDir up to filesystem root
  const chain: string[] = [];
  let cursor = parentDir;
  while (true) {
    chain.push(cursor);
    const next = path.dirname(cursor);
    if (next === cursor) {
      break;
    }
    cursor = next;
  }

  // Inspect existing ancestors from shallowest to deepest so any symlinked ancestor is rejected
  const missingSegments: string[] = [];
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const seg = chain[i];
    if (seg === undefined) {
      continue;
    }
    try {
      const stat = fs.lstatSync(seg);
      if (stat.isSymbolicLink()) {
        if (!isAllowedSystemRootSymlink(seg, stat, platform)) {
          throw new Error(`${label} parent directory "${seg}" must not be a symbolic link.`);
        }
        // Verify resolved OS compatibility symlink points to a directory
        if (!fs.statSync(seg).isDirectory()) {
          throw new Error(`${label} parent path "${seg}" is not a directory.`);
        }
      } else if (!stat.isDirectory()) {
        throw new Error(`${label} parent path "${seg}" is not a directory.`);
      }
    } catch (error: unknown) {
      if (getErrnoCode(error) !== "ENOENT") {
        throw error;
      }
      missingSegments.push(seg);
    }
  }

  if (!options.create) {
    return;
  }

  for (const dirToCreate of missingSegments) {
    fs.mkdirSync(dirToCreate, { mode: 0o700 });
    if (platform !== "win32") {
      fs.chmodSync(dirToCreate, 0o700);
    }
  }
}

function writeAllUtf8Sync(fd: number, content: string): void {
  const buffer = Buffer.from(content, "utf8");
  let offset = 0;
  while (offset < buffer.length) {
    const written = fs.writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) {
      throw new Error("Short write while persisting owner-only file.");
    }
    offset += written;
  }
}

/**
 * Atomically creates a brand-new owner-only (`0600`) regular file without
 * following symlinks, writes every UTF-8 byte, fsyncs, and removes the partial
 * file if any step fails.
 */
function writeNewOwnerOnlyFile(
  filePath: string,
  content: string,
  label: string,
  platform: NodeJS.Platform,
): void {
  const openFlags =
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    fs.constants.O_WRONLY |
    (fs.constants.O_NOFOLLOW ?? 0);

  let fd: number;
  try {
    fd = fs.openSync(filePath, openFlags, 0o600);
  } catch (error: unknown) {
    const code = getErrnoCode(error);
    if (code === "ELOOP") {
      throw new Error(`${label} "${filePath}" must not be a symbolic link.`, { cause: error });
    }
    if (code === "EEXIST") {
      throw new Error(
        `${label} "${filePath}" already exists. Choose a new path or remove the existing file first.`,
        { cause: error },
      );
    }
    throw new Error(`Unable to create ${label.toLowerCase()} "${filePath}".`, { cause: error });
  }

  let completed = false;
  try {
    if (platform !== "win32") {
      fs.fchmodSync(fd, 0o600);
    }
    writeAllUtf8Sync(fd, content);
    fs.fsyncSync(fd);
    completed = true;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Ensure partial-file rollback still executes even if closeSync fails
    }
    if (!completed) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore cleanup failure after write error
      }
    }
  }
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

/**
 * Serializes cross-process `config.json` registration transactions via an
 * exclusive owner-only lock file (`<configPath>.lock`) created atomically with
 * `O_CREAT | O_EXCL | O_NOFOLLOW`.
 */
export function withConfigRegistrationLock<T>(
  configPath: string,
  fn: () => T,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): T {
  const platform = options.platform ?? process.platform;
  ensureSafeParentDirectory(configPath, "Config file", { create: true, platform });

  const lockPath = `${configPath}.lock`;
  const lockFlags =
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    fs.constants.O_WRONLY |
    (fs.constants.O_NOFOLLOW ?? 0);

  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let acquired = false;

  while (!acquired) {
    try {
      const fd = fs.openSync(lockPath, lockFlags, 0o600);
      try {
        writeAllUtf8Sync(fd, `${String(process.pid)}\n`);
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
    } catch (error: unknown) {
      const code = getErrnoCode(error);
      if (code === "ELOOP") {
        throw new Error(`Config lock path "${lockPath}" must not be a symbolic link.`, {
          cause: error,
        });
      }
      if (code !== "EEXIST") {
        throw new Error(`Unable to acquire config registration lock "${lockPath}".`, {
          cause: error,
        });
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for concurrent config registration lock "${lockPath}". Retry or remove stale lock if no other daysplice command is running.`,
          { cause: error },
        );
      }
      Atomics.wait(LOCK_WAIT_BUFFER, 0, 0, LOCK_WAIT_INTERVAL_MS);
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore lock cleanup failure on exit
    }
  }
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
  const platform = options.platform ?? process.platform;
  const { configPath, serializedJson } = prepared;

  ensureSafeParentDirectory(configPath, "Config file", { create: true, platform });

  // Guard against symlink swap before creating temp file
  try {
    const existing = fs.lstatSync(configPath);
    if (existing.isSymbolicLink()) {
      throw new Error(`Local config file "${configPath}" must not be a symbolic link.`);
    }
    if (!existing.isFile()) {
      throw new Error(`Local config file "${configPath}" must be a regular file.`);
    }
  } catch (error: unknown) {
    if (getErrnoCode(error) !== "ENOENT") {
      throw error;
    }
  }

  const tempPath = `${configPath}.tmp.${randomBytes(8).toString("hex")}`;
  writeNewOwnerOnlyFile(tempPath, serializedJson, "Temporary config file", platform);

  try {
    // Final non-symlink check right before atomic rename
    try {
      const targetStat = fs.lstatSync(configPath);
      if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
        throw new Error(`Local config file "${configPath}" must be a regular non-symlink file.`);
      }
    } catch (error: unknown) {
      if (getErrnoCode(error) !== "ENOENT") {
        throw error;
      }
    }

    fs.renameSync(tempPath, configPath);
  } catch (error: unknown) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // Ignore temp cleanup error
    }
    throw error;
  }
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
