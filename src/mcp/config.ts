import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import sea from "node:sea";
import { fileURLToPath } from "node:url";
import { MCP_MIN_TOKEN_LENGTH } from "../contracts/index.ts";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const DEFAULT_SERVICE_URL = "http://127.0.0.1:43110";
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const MIN_REQUEST_TIMEOUT_MS = 500;
const MAX_REQUEST_TIMEOUT_MS = 60_000;
const MAX_TOKEN_LENGTH = 512;
const MAX_TOKEN_FILE_BYTES = 4096;

export interface McpServerConfig {
  readonly serviceUrl: string;
  readonly token: string;
  readonly requestTimeoutMs: number;
  readonly serverVersion: string;
  readonly allowWriteProposals: boolean;
}

export interface McpServerConfigOverrides {
  readonly serviceUrl?: string;
  readonly token?: string;
  readonly tokenFilePath?: string;
  readonly requestTimeoutMs?: number;
  readonly serverVersion?: string;
  readonly allowWriteProposals?: boolean;
}

function hasControlCharacters(value: string): boolean {
  for (let idx = 0; idx < value.length; idx += 1) {
    const code = value.charCodeAt(idx);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeLoopbackHostname(hostname: string): string {
  const lowered = hostname.trim().toLowerCase();
  if (lowered.startsWith("[") && lowered.endsWith("]")) {
    return lowered.slice(1, -1);
  }
  return lowered;
}

export function assertLoopbackServiceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || hasControlCharacters(trimmed)) {
    throw new Error("Daysplice service URL must be a valid non-empty loopback http:// URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Invalid Daysplice service URL: expected a loopback http:// URL without embedded credentials.",
    );
  }

  if (parsed.protocol !== "http:") {
    throw new Error(
      `Invalid Daysplice service URL protocol "${parsed.protocol}": local MCP requires http:// on loopback.`,
    );
  }

  const normalizedHost = normalizeLoopbackHostname(parsed.hostname);
  if (!LOOPBACK_HOSTS.has(normalizedHost)) {
    throw new Error(
      `Daysplice MCP service URL must target a loopback host (127.0.0.1, localhost, ::1). Received hostname: "${parsed.hostname}".`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Daysplice service URL must not include embedded credentials.");
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Daysplice service URL must not include a query string or fragment.");
  }

  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new Error("Daysplice service URL must point to the loopback service origin without a base path.");
  }

  return parsed.origin;
}

function assertValidMcpTokenSecret(rawToken: string, sourceLabel: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.length < MCP_MIN_TOKEN_LENGTH || trimmed.length > MAX_TOKEN_LENGTH) {
    throw new Error(
      `${sourceLabel} must be between ${String(MCP_MIN_TOKEN_LENGTH)} and ${String(MAX_TOKEN_LENGTH)} characters.`,
    );
  }
  if (/[\s\r\n]/.test(trimmed) || hasControlCharacters(trimmed)) {
    throw new Error(`${sourceLabel} must not contain whitespace or control characters.`);
  }
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    const code = trimmed.charCodeAt(idx);
    if (code <= 0x20 || code >= 0x7f) {
      throw new Error(`${sourceLabel} must contain printable ASCII characters only.`);
    }
  }
  return trimmed;
}

function readTokenFromFile(rawPath: string, cwd: string): string {
  const resolvedPath = path.resolve(cwd, rawPath.trim());
  // On platforms without O_NOFOLLOW (e.g. Windows), explicitly reject symlinks via lstat first
  if (fs.constants.O_NOFOLLOW === undefined) {
    try {
      if (fs.lstatSync(resolvedPath).isSymbolicLink()) {
        throw new Error(`DAYSPLICE_MCP_TOKEN_FILE must not be a symbolic link: "${resolvedPath}".`);
      }
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code)
          : "";
      if (code !== "ENOENT") {
        throw error;
      }
    }
  }

  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);

  let fd: number;
  try {
    fd = fs.openSync(resolvedPath, openFlags);
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "";
    if (code === "ENOENT") {
      throw new Error(`Configured DAYSPLICE_MCP_TOKEN_FILE was not found: "${resolvedPath}".`, {
        cause: error,
      });
    }
    if (code === "ELOOP") {
      throw new Error(`DAYSPLICE_MCP_TOKEN_FILE must not be a symbolic link: "${resolvedPath}".`, {
        cause: error,
      });
    }
    throw new Error(`Unable to open DAYSPLICE_MCP_TOKEN_FILE: "${resolvedPath}".`, {
      cause: error,
    });
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`DAYSPLICE_MCP_TOKEN_FILE must be a regular file: "${resolvedPath}".`);
    }

    if (process.platform !== "win32") {
      if ((stat.mode & 0o077) !== 0) {
        throw new Error(
          `DAYSPLICE_MCP_TOKEN_FILE "${resolvedPath}" has overly broad permissions. Restrict it to owner-only access with "chmod 600".`,
        );
      }
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
        throw new Error(
          `DAYSPLICE_MCP_TOKEN_FILE "${resolvedPath}" must be owned by the current user.`,
        );
      }
    }

    if (stat.size > MAX_TOKEN_FILE_BYTES) {
      throw new Error(
        `DAYSPLICE_MCP_TOKEN_FILE "${resolvedPath}" exceeds the ${String(MAX_TOKEN_FILE_BYTES)}-byte safety limit.`,
      );
    }

    const buf = Buffer.allocUnsafe(MAX_TOKEN_FILE_BYTES + 1);
    let totalRead = 0;
    while (totalRead <= MAX_TOKEN_FILE_BYTES) {
      const bytesRead = fs.readSync(
        fd,
        buf,
        totalRead,
        MAX_TOKEN_FILE_BYTES + 1 - totalRead,
        null,
      );
      if (bytesRead === 0) {
        break;
      }
      totalRead += bytesRead;
    }
    if (totalRead > MAX_TOKEN_FILE_BYTES) {
      throw new Error(
        `DAYSPLICE_MCP_TOKEN_FILE "${resolvedPath}" exceeds the ${String(MAX_TOKEN_FILE_BYTES)}-byte safety limit.`,
      );
    }

    const contents = buf.subarray(0, totalRead).toString("utf8");
    return assertValidMcpTokenSecret(contents, "DAYSPLICE_MCP_TOKEN_FILE");
  } finally {
    fs.closeSync(fd);
  }
}

function parseStrictBooleanEnv(
  overrideValue: boolean | undefined,
  envValue: string | undefined,
  envName: string,
  fallback: boolean,
): boolean {
  if (overrideValue !== undefined) {
    return overrideValue;
  }
  if (envValue === undefined || envValue.trim() === "") {
    return fallback;
  }
  const normalized = envValue.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new Error(`Invalid ${envName}: expected "true" or "false".`);
}

function parseTimeoutMs(
  overrideValue: number | undefined,
  envValue: string | undefined,
): number {
  const candidate =
    overrideValue !== undefined
      ? overrideValue
      : envValue !== undefined && envValue.trim() !== ""
        ? Number(envValue.trim())
        : DEFAULT_REQUEST_TIMEOUT_MS;

  if (
    !Number.isInteger(candidate) ||
    candidate < MIN_REQUEST_TIMEOUT_MS ||
    candidate > MAX_REQUEST_TIMEOUT_MS
  ) {
    throw new RangeError(
      `Invalid DAYSPLICE_MCP_TIMEOUT_MS: expected an integer from ${String(MIN_REQUEST_TIMEOUT_MS)} to ${String(MAX_REQUEST_TIMEOUT_MS)}.`,
    );
  }
  return candidate;
}

function readPackageVersionFromDir(startDir: string): string | null {
  let current = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    const pkgPath = path.join(current, "package.json");
    if (fs.existsSync(pkgPath)) {
      const parsed: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "version" in parsed &&
        typeof (parsed as { version: unknown }).version === "string" &&
        (parsed as { version: string }).version.length > 0
      ) {
        return (parsed as { version: string }).version;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

function readPackageVersion(): string {
  try {
    if (typeof sea.isSea === "function" && sea.isSea()) {
      const raw = sea.getAsset("daysplice:metadata.json", "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "version" in parsed &&
        typeof (parsed as { version: unknown }).version === "string" &&
        (parsed as { version: string }).version.length > 0
      ) {
        return (parsed as { version: string }).version;
      }
    }
  } catch {
    // Fall through to package.json lookup
  }

  try {
    const found = readPackageVersionFromDir(path.dirname(fileURLToPath(import.meta.url)));
    if (found !== null) {
      return found;
    }
  } catch {
    // Bundled CJS (e.g. Docker image) has no import.meta.url; fall through to argv[1]
  }

  const entryScript = process.argv[1];
  if (typeof entryScript === "string" && entryScript.length > 0) {
    try {
      const found = readPackageVersionFromDir(path.dirname(fs.realpathSync(entryScript)));
      if (found !== null) {
        return found;
      }
    } catch {
      // Fall back to default version
    }
  }
  return "0.1.0";
}

const PACKAGE_VERSION = readPackageVersion();

export function assertNoCliSecretFlags(argv: readonly string[]): void {
  for (const arg of argv) {
    if (
      arg === "--token" ||
      arg.startsWith("--token=") ||
      arg === "--mcp-token" ||
      arg.startsWith("--mcp-token=") ||
      arg === "-t" ||
      arg.startsWith("-t")
    ) {
      throw new Error(
        "Passing MCP tokens via command-line flags is forbidden because CLI arguments are exposed in process lists. Use DAYSPLICE_MCP_TOKEN_FILE (chmod 600) or DAYSPLICE_MCP_TOKEN.",
      );
    }
  }
}

export function resolveMcpServerConfig(
  overrides: McpServerConfigOverrides = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  argv: readonly string[] = process.argv.slice(2),
  cwd: string = process.cwd(),
): McpServerConfig {
  assertNoCliSecretFlags(argv);

  const serviceUrl = assertLoopbackServiceUrl(
    overrides.serviceUrl ?? env["DAYSPLICE_URL"] ?? DEFAULT_SERVICE_URL,
  );

  let token: string;
  if (overrides.token !== undefined) {
    token = assertValidMcpTokenSecret(overrides.token, "MCP token");
  } else {
    const tokenFile = overrides.tokenFilePath ?? env["DAYSPLICE_MCP_TOKEN_FILE"];
    if (tokenFile !== undefined && tokenFile.trim().length > 0) {
      token = readTokenFromFile(tokenFile, cwd);
    } else if (env["DAYSPLICE_MCP_TOKEN"] !== undefined && env["DAYSPLICE_MCP_TOKEN"].trim() !== "") {
      token = assertValidMcpTokenSecret(env["DAYSPLICE_MCP_TOKEN"], "DAYSPLICE_MCP_TOKEN");
    } else {
      throw new Error(
        'Missing local MCP token. Set --token-file / DAYSPLICE_MCP_TOKEN_FILE (chmod 600, recommended) or DAYSPLICE_MCP_TOKEN. Run "daysplice mcp token create" (or "npm run mcp:token") to generate a scoped read-only token.',
      );
    }
  }

  const requestTimeoutMs = parseTimeoutMs(
    overrides.requestTimeoutMs,
    env["DAYSPLICE_MCP_TIMEOUT_MS"],
  );
  const allowWriteProposals = parseStrictBooleanEnv(
    overrides.allowWriteProposals,
    env["DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS"],
    "DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS",
    false,
  );

  return {
    serviceUrl,
    token,
    requestTimeoutMs,
    serverVersion: overrides.serverVersion ?? env["npm_package_version"] ?? PACKAGE_VERSION,
    allowWriteProposals,
  };
}
