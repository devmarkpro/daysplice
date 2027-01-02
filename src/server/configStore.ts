import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import type { SettingsPathsSummaryV1 } from "../contracts/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertValidTimeZone,
  localConfigFileSchema,
  MAX_LOCAL_CONFIG_FILE_BYTES,
  parseLocalConfigFileJson,
  readOwnerOnlyFileUtf8,
  type LocalConfigFileData,
} from "./config.ts";

const DARWIN_SYSTEM_ROOT_SYMLINKS = new Set(["/var", "/tmp", "/etc"]);
const LOCK_WAIT_INTERVAL_MS = 25;
const LOCK_MAX_WAIT_MS = 3_000;
const LOCK_WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export interface InspectedConfigDataPaths extends SettingsPathsSummaryV1 {
  readonly dataDirExists: boolean;
  readonly dataDirIsSymlink: boolean;
  readonly configIsSymlink: boolean;
}

export class ConfigFileSafetyError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ConfigFileSafetyError";
  }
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
          throw new ConfigFileSafetyError(
            `${label} parent directory "${seg}" must not be a symbolic link.`,
          );
        }
        if (!fs.statSync(seg).isDirectory()) {
          throw new ConfigFileSafetyError(`${label} parent path "${seg}" is not a directory.`);
        }
      } else if (!stat.isDirectory()) {
        throw new ConfigFileSafetyError(`${label} parent path "${seg}" is not a directory.`);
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
export function writeNewOwnerOnlyFile(
  filePath: string,
  content: string,
  label: string,
  platform: NodeJS.Platform = process.platform,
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
      throw new ConfigFileSafetyError(`${label} "${filePath}" must not be a symbolic link.`, {
        cause: error,
      });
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

function acquireLockOnce(lockPath: string, lockFlags: number): boolean {
  let fd: number;
  try {
    fd = fs.openSync(lockPath, lockFlags, 0o600);
  } catch (error: unknown) {
    const code = getErrnoCode(error);
    if (code === "ELOOP") {
      throw new ConfigFileSafetyError(
        `Config lock path "${lockPath}" must not be a symbolic link.`,
        { cause: error },
      );
    }
    if (code === "EEXIST") {
      return false;
    }
    throw new Error(`Unable to acquire config lock "${lockPath}".`, { cause: error });
  }

  let closed = false;
  try {
    writeAllUtf8Sync(fd, `${String(process.pid)}\n`);
    fs.closeSync(fd);
    closed = true;
  } catch (error: unknown) {
    if (!closed) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore secondary close error during lock cleanup
      }
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore lock cleanup failure after write/close error
    }
    throw error;
  }
  return true;
}

/**
 * Serializes cross-process `config.json` updates via an exclusive owner-only
 * lock file (`<configPath>.lock`) created atomically with `O_CREAT | O_EXCL | O_NOFOLLOW`.
 */
export function withConfigFileLock<T>(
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
  while (!acquireLockOnce(lockPath, lockFlags)) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for concurrent config lock "${lockPath}". Retry or remove stale lock if no other daysplice command is running.`,
      );
    }
    Atomics.wait(LOCK_WAIT_BUFFER, 0, 0, LOCK_WAIT_INTERVAL_MS);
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

/**
 * Non-blocking async variant of `withConfigFileLock` for Fastify HTTP handlers
 * so lock contention never blocks the Node event loop with `Atomics.wait`.
 */
export async function withConfigFileLockAsync<T>(
  configPath: string,
  fn: () => T | Promise<T>,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): Promise<T> {
  const platform = options.platform ?? process.platform;
  ensureSafeParentDirectory(configPath, "Config file", { create: true, platform });

  const lockPath = `${configPath}.lock`;
  const lockFlags =
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    fs.constants.O_WRONLY |
    (fs.constants.O_NOFOLLOW ?? 0);

  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  while (!acquireLockOnce(lockPath, lockFlags)) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for concurrent config lock "${lockPath}". Retry or remove stale lock if no other daysplice command is running.`,
      );
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, LOCK_WAIT_INTERVAL_MS);
    });
  }

  try {
    return await fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore lock cleanup failure on exit
    }
  }
}

export function commitOwnerOnlyConfigFile(
  configPath: string,
  serializedJson: string,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): void {
  const platform = options.platform ?? process.platform;

  if (Buffer.byteLength(serializedJson, "utf8") > MAX_LOCAL_CONFIG_FILE_BYTES) {
    throw new Error(
      `Local config file "${configPath}" exceeds the ${String(MAX_LOCAL_CONFIG_FILE_BYTES)}-byte safety limit.`,
    );
  }

  ensureSafeParentDirectory(configPath, "Config file", { create: true, platform });

  try {
    const existing = fs.lstatSync(configPath);
    if (existing.isSymbolicLink()) {
      throw new ConfigFileSafetyError(
        `Local config file "${configPath}" must not be a symbolic link.`,
      );
    }
    if (!existing.isFile()) {
      throw new ConfigFileSafetyError(`Local config file "${configPath}" must be a regular file.`);
    }
  } catch (error: unknown) {
    if (getErrnoCode(error) !== "ENOENT") {
      throw error;
    }
  }

  const tempPath = `${configPath}.tmp.${randomBytes(8).toString("hex")}`;
  writeNewOwnerOnlyFile(tempPath, serializedJson, "Temporary config file", platform);

  try {
    try {
      const targetStat = fs.lstatSync(configPath);
      if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
        throw new ConfigFileSafetyError(
          `Local config file "${configPath}" must be a regular non-symlink file.`,
        );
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

export function inspectOwnerOnlyConfigPaths(options: {
  readonly dataDir: string;
  readonly configPath: string;
  readonly platform?: NodeJS.Platform | undefined;
  readonly getuid?: (() => number) | undefined;
}): InspectedConfigDataPaths {
  const platform = options.platform ?? process.platform;
  const defaultGetuid =
    typeof process.getuid === "function" ? process.getuid.bind(process) : undefined;
  const getuid = options.getuid ?? defaultGetuid;

  const { dataDir, configPath } = options;
  const databasePath = path.join(dataDir, "daysplice.sqlite");
  const backupsDir = path.join(dataDir, "backups");

  let dataDirExists = false;
  let dataDirIsSymlink = false;
  try {
    const dirStat = fs.lstatSync(dataDir);
    dataDirExists = true;
    dataDirIsSymlink = dirStat.isSymbolicLink();
  } catch {
    // Missing or inaccessible data directory keeps defaults (false)
  }

  const databaseExists = fs.existsSync(databasePath);

  let configExists = false;
  let configIsSymlink = false;
  let configPermissionsOk = !dataDirIsSymlink;
  let configPermissionWarning: string | null = dataDirIsSymlink
    ? `Data directory "${dataDir}" must not be a symbolic link.`
    : null;

  const appendWarning = (message: string): void => {
    configPermissionsOk = false;
    configPermissionWarning =
      configPermissionWarning === null ? message : `${configPermissionWarning} ${message}`;
  };

  try {
    const stat = fs.lstatSync(configPath);
    configExists = true;
    if (stat.isSymbolicLink()) {
      configIsSymlink = true;
      appendWarning(`Config file "${configPath}" must not be a symbolic link.`);
    } else if (!stat.isFile()) {
      appendWarning(`Config path "${configPath}" must be a regular file.`);
    } else if (platform !== "win32") {
      if ((stat.mode & 0o077) !== 0) {
        appendWarning(
          `Config file "${configPath}" has overly broad permissions; run "chmod 600 ${configPath}".`,
        );
      } else if (getuid !== undefined && stat.uid !== getuid()) {
        appendWarning(`Config file "${configPath}" is not owned by the current user.`);
      }
    }
  } catch (error: unknown) {
    if (getErrnoCode(error) !== "ENOENT") {
      appendWarning(`Unable to inspect config file "${configPath}".`);
    }
  }

  return {
    dataDir,
    configPath,
    databasePath,
    backupsDir,
    dataDirExists,
    dataDirIsSymlink,
    configExists,
    configIsSymlink,
    configPermissionsOk,
    configPermissionWarning,
    databaseExists,
  };
}

export function readLocalConfigFileIfPresent(
  configPath: string,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): LocalConfigFileData | null {
  ensureSafeParentDirectory(configPath, "Config file", {
    create: false,
    platform: options.platform,
  });

  const rawText = readOwnerOnlyFileUtf8(
    configPath,
    "Local config file",
    MAX_LOCAL_CONFIG_FILE_BYTES,
    false,
  );
  if (rawText === null) {
    return null;
  }

  return parseLocalConfigFileJson(rawText, configPath);
}

function normalizeLocalConfigForWrite(
  candidate: LocalConfigFileData,
  options: { readonly allowContainerGateway?: boolean | undefined } = {},
): LocalConfigFileData {
  const next: {
    reportingTimeZone?: string;
    activityWatchUrl?: string;
    activityWatchApiKey?: string;
    mcpTokens?: NonNullable<LocalConfigFileData["mcpTokens"]>;
    icons?: NonNullable<LocalConfigFileData["icons"]>;
    review?: NonNullable<LocalConfigFileData["review"]>;
    ai?: NonNullable<LocalConfigFileData["ai"]>;
  } = {};

  if (candidate.reportingTimeZone !== undefined) {
    next.reportingTimeZone = assertValidTimeZone(candidate.reportingTimeZone);
  }
  if (candidate.activityWatchUrl !== undefined) {
    next.activityWatchUrl = assertLoopbackActivityWatchUrl(candidate.activityWatchUrl, {
      allowContainerGateway: options.allowContainerGateway === true,
    });
  }
  if (candidate.activityWatchApiKey !== undefined) {
    next.activityWatchApiKey = candidate.activityWatchApiKey;
  }
  if (candidate.mcpTokens !== undefined) {
    next.mcpTokens = candidate.mcpTokens;
  }
  if (candidate.icons !== undefined) {
    const cleanIcons: {
      enabled?: boolean;
      fetchOnline?: boolean;
      source?: NonNullable<NonNullable<LocalConfigFileData["icons"]>["source"]>;
    } = {};
    if (candidate.icons.enabled !== undefined) {
      cleanIcons.enabled = candidate.icons.enabled;
    }
    if (candidate.icons.fetchOnline !== undefined) {
      cleanIcons.fetchOnline = candidate.icons.fetchOnline;
    }
    if (candidate.icons.source !== undefined) {
      cleanIcons.source = candidate.icons.source;
    }
    if (Object.keys(cleanIcons).length > 0) {
      next.icons = cleanIcons;
    }
  }
  if (candidate.review?.foldGapsUnderSeconds !== undefined) {
    next.review = { foldGapsUnderSeconds: candidate.review.foldGapsUnderSeconds };
  }
  if (candidate.ai !== undefined) {
    next.ai = candidate.ai;
  }

  localConfigFileSchema.parse(next);
  return next;
}

/**
 * Atomically reads, mutates, validates, and persists owner-only `0600` `config.json`
 * under a cross-process lock, preserving all untouched keys (including secrets and MCP tokens).
 */
export function updateLocalConfigFile(
  configPath: string,
  mutator: (current: LocalConfigFileData) => LocalConfigFileData,
  options: {
    readonly platform?: NodeJS.Platform | undefined;
    readonly allowContainerGateway?: boolean | undefined;
  } = {},
): LocalConfigFileData {
  const platform = options.platform ?? process.platform;
  return withConfigFileLock(
    configPath,
    () => {
      const existing = readLocalConfigFileIfPresent(configPath, { platform }) ?? {};
      const mutated = mutator(existing);
      const validated = normalizeLocalConfigForWrite(mutated, {
        allowContainerGateway: options.allowContainerGateway,
      });
      commitOwnerOnlyConfigFile(configPath, `${JSON.stringify(validated, null, 2)}\n`, {
        platform,
      });
      return validated;
    },
    { platform },
  );
}

/**
 * Async variant of `updateLocalConfigFile` using non-blocking lock backoff for HTTP handlers.
 */
export function updateLocalConfigFileAsync(
  configPath: string,
  mutator: (current: LocalConfigFileData) => LocalConfigFileData,
  options: {
    readonly platform?: NodeJS.Platform | undefined;
    readonly allowContainerGateway?: boolean | undefined;
  } = {},
): Promise<LocalConfigFileData> {
  const platform = options.platform ?? process.platform;
  return withConfigFileLockAsync(
    configPath,
    () => {
      const existing = readLocalConfigFileIfPresent(configPath, { platform }) ?? {};
      const mutated = mutator(existing);
      const validated = normalizeLocalConfigForWrite(mutated, {
        allowContainerGateway: options.allowContainerGateway,
      });
      commitOwnerOnlyConfigFile(configPath, `${JSON.stringify(validated, null, 2)}\n`, {
        platform,
      });
      return validated;
    },
    { platform },
  );
}
