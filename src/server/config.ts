import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  AI_DEFAULT_TIMEOUT_MS,
  AI_MAX_TIMEOUT_MS,
  AI_MIN_TIMEOUT_MS,
  AI_PROVIDER_IDS,
  DEFAULT_AI_PROVIDER_CATALOG_V1,
  DEFAULT_AI_PROVIDER_SETTINGS_V1,
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_REVIEW_SETTINGS_V1,
  aiEffortLevelV1Schema,
  aiModelIdV1Schema,
  aiProviderIdV1Schema,
  foldGapsUnderSecondsV1Schema,
  iconSourceV1Schema,
  MCP_DEFAULT_PROPOSAL_TTL_MS,
  MCP_MAX_PROPOSAL_TTL_MS,
  MCP_MIN_PROPOSAL_TTL_MS,
  partialIconSettingsV1Schema,
  partialReviewSettingsV1Schema,
  type AiEffortLevelV1,
  type AiModelIdV1,
  type AiProviderIdV1,
  type AiProviderSettingsV1,
  type IconSettingsV1,
  type IconSourceV1,
  type PartialIconSettingsV1,
  type PartialReviewSettingsV1,
  type ReviewSettingsV1,
} from "../contracts/index.ts";
import { assertValidReportingTimeZone } from "../domain/index.ts";
import {
  mcpTokenConfigEntrySchema,
  normalizeMcpTokenConfigs,
  parseMcpScopesEnv,
  type McpTokenConfigInput,
  type McpTokenConfigOrNormalized,
  type NormalizedMcpTokenRecord,
} from "./auth/mcpTokens.ts";
import { isSeaRuntime, readSeaEmbeddedVersion } from "./embeddedClient.ts";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const CONTAINER_BIND_HOSTS = new Set(["0.0.0.0", "::"]);
const CONTAINER_GATEWAY_HOSTS = new Set(["host.docker.internal", "host.containers.internal"]);

const DEFAULT_AW_BUCKETS_PATH = "/api/0/buckets/";
const DEFAULT_AW_EVENTS_PATH_TEMPLATE = "/api/0/buckets/{bucketId}/events";
const DEFAULT_AW_CHUNK_DURATION_MS = 6 * 60 * 60 * 1000;
const DEFAULT_AW_MIN_CHUNK_DURATION_MS = 60 * 1000;
const DEFAULT_AW_MAX_EVENTS_PER_REQUEST = 1000;
const DEFAULT_AW_MAX_REQUESTS_PER_BUCKET = 64;
const DEFAULT_AW_MAX_RANGE_MS = 14 * 24 * 60 * 60 * 1000;
const DEFAULT_AW_REQUEST_TIMEOUT_MS = 5000;

const MAX_AW_RANGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_AW_EVENTS_PER_REQUEST = 50_000;
const MAX_AW_REQUESTS_PER_BUCKET = 1_000;
const MAX_AW_REQUEST_TIMEOUT_MS = 60_000;

const DEFAULT_ROLLUP_MAX_CHUNKS = 60;
const MAX_ROLLUP_MAX_CHUNKS = 366;
const DEFAULT_ROLLUP_CACHE_MAX_ENTRIES = 800;
const MAX_ROLLUP_CACHE_MAX_ENTRIES = 5_000;
const DEFAULT_ROLLUP_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_ROLLUP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export const localAiProviderConfigFileSchema = z.strictObject({
  executablePath: z
    .string()
    .min(1)
    .max(1024)
    .refine((value) => !value.includes("\0") && !/[\r\n]/.test(value), {
      message: "Executable path must not contain NUL or newline characters.",
    })
    .optional(),
  model: aiModelIdV1Schema.optional(),
  effort: aiEffortLevelV1Schema.optional(),
  allowedModels: z.array(aiModelIdV1Schema).max(32).optional(),
});
export type LocalAiProviderConfigFileData = z.infer<typeof localAiProviderConfigFileSchema>;

export const localAiConfigFileSchema = z.strictObject({
  autopilot: z.strictObject({ enabled: z.boolean().optional(), triggerTokenSha256: z.string().regex(/^[0-9a-f]{64}$/).optional() }).optional(),
  enabled: z.boolean().optional(),
  activeProvider: aiProviderIdV1Schema.nullable().optional(),
  timeoutMs: z.number().int().min(AI_MIN_TIMEOUT_MS).max(AI_MAX_TIMEOUT_MS).optional(),
  providers: z
    .strictObject({
      claude: localAiProviderConfigFileSchema.optional(),
      codex: localAiProviderConfigFileSchema.optional(),
      agy: localAiProviderConfigFileSchema.optional(),
      opencode: localAiProviderConfigFileSchema.optional(),
    })
    .optional(),
});
export type LocalAiConfigFileData = z.infer<typeof localAiConfigFileSchema>;

export const localConfigFileSchema = z.strictObject({
  reportingTimeZone: z.string().min(1).optional(),
  activityWatchUrl: z.string().min(1).optional(),
  activityWatchApiKey: z.string().optional(),
  mcpTokens: z.array(mcpTokenConfigEntrySchema).max(32).optional(),
  icons: partialIconSettingsV1Schema.optional(),
  review: partialReviewSettingsV1Schema.optional(),
  ai: localAiConfigFileSchema.optional(),
});

export interface AiServerConfig {
  readonly autopilot?: LocalAiConfigFileData["autopilot"];
  readonly settings: AiProviderSettingsV1;
  readonly executablePaths: Readonly<Record<AiProviderIdV1, string | null>>;
  readonly allowedModels: Readonly<Record<AiProviderIdV1, readonly string[]>>;
}

export interface ActivityWatchAdapterConfig {
  readonly bucketsPath: string;
  readonly bucketEventsPathTemplate: string;
  readonly chunkDurationMs: number;
  readonly minChunkDurationMs: number;
  readonly maxEventsPerRequest: number;
  readonly maxRequestsPerBucket: number;
  readonly maxRangeMs: number;
  readonly requestTimeoutMs: number;
}

export interface RollupConfig {
  readonly maxChunksPerRequest: number;
  readonly cacheMaxEntries: number;
  readonly cacheTtlMs: number;
}

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly containerMode: boolean;
  readonly dataDir: string;
  readonly configPath: string;
  readonly clientDistDir: string;
  readonly serveClient: boolean;
  readonly reportingTimeZone: string;
  readonly activityWatchUrl: string;
  readonly activityWatchApiKey?: string;
  readonly uiBootstrapSecret?: string;
  readonly mcpTokens: readonly NormalizedMcpTokenRecord[];
  readonly mcpProposalTtlMs: number;
  readonly mcpAllowWriteProposals: boolean;
  readonly icons: IconSettingsV1;
  readonly iconOverrides: PartialIconSettingsV1;
  readonly review: ReviewSettingsV1;
  readonly reviewOverrides: PartialReviewSettingsV1;
  readonly ai: AiServerConfig;
  readonly aiOverrides?: LocalAiConfigFileData;
  readonly activityWatch: ActivityWatchAdapterConfig;
  readonly rollup: RollupConfig;
  readonly appVersion: string;
  readonly logger: boolean;
  readonly now: () => Date;
}

export type PublicServerConfig = Omit<
  ServerConfig,
  "activityWatchApiKey" | "uiBootstrapSecret" | "mcpTokens" | "ai" | "aiOverrides"
> & {
  readonly hasActivityWatchApiKey: boolean;
  readonly mcpTokenCount: number;
  readonly ai: AiProviderSettingsV1;
};

export interface ServerConfigOverrides {
  readonly host?: string;
  readonly port?: number;
  readonly containerMode?: boolean;
  readonly dataDir?: string;
  readonly clientDistDir?: string;
  readonly serveClient?: boolean;
  readonly reportingTimeZone?: string;
  readonly activityWatchUrl?: string;
  readonly activityWatchApiKey?: string;
  readonly uiBootstrapSecret?: string;
  readonly mcpTokens?: readonly McpTokenConfigOrNormalized[];
  readonly mcpProposalTtlMs?: number;
  readonly mcpAllowWriteProposals?: boolean;
  readonly icons?: PartialIconSettingsV1;
  readonly review?: PartialReviewSettingsV1;
  readonly ai?: LocalAiConfigFileData;
  readonly activityWatch?: Partial<ActivityWatchAdapterConfig>;
  readonly rollup?: Partial<RollupConfig>;
  readonly localConfigPath?: string;
  readonly appVersion?: string;
  readonly logger?: boolean;
  readonly now?: () => Date;
}

function searchPackageRootFrom(startDir: string): string | null {
  let current = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    if (fs.existsSync(path.join(current, "package.json"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

function findPackageRoot(): string {
  if (isSeaRuntime()) {
    return process.cwd();
  }
  try {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const found = searchPackageRootFrom(moduleDir);
    if (found !== null) {
      return found;
    }
  } catch {
    // Bundled CJS (e.g. Docker image) has no import.meta.url; fall through to argv[1]
  }
  const entryScript = process.argv[1];
  if (typeof entryScript === "string" && entryScript.length > 0) {
    try {
      const entryDir = path.dirname(fs.realpathSync(entryScript));
      const found = searchPackageRootFrom(entryDir);
      if (found !== null) {
        return found;
      }
    } catch {
      // Ignore unresolvable argv[1]
    }
  }
  return process.cwd();
}

const PACKAGE_ROOT = findPackageRoot();

export function getPackageRoot(): string {
  return PACKAGE_ROOT;
}

const RESOLVED_SERVER_CONFIG_TAG = Symbol("daysplice.resolvedServerConfig");

export function isResolvedServerConfig(
  value: ServerConfig | ServerConfigOverrides,
): value is ServerConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    RESOLVED_SERVER_CONFIG_TAG in value &&
    (value as Record<symbol, unknown>)[RESOLVED_SERVER_CONFIG_TAG] === true
  );
}

function readPackageVersion(): string {
  const seaVersion = readSeaEmbeddedVersion();
  if (seaVersion !== null) {
    return seaVersion;
  }
  try {
    const raw = fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8");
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
  } catch {
    // Fall back to default version below
  }
  return "0.1.0";
}

const PACKAGE_VERSION = readPackageVersion();

export function getPackageVersion(): string {
  return PACKAGE_VERSION;
}

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, "");
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHost(host));
}

export function isContainerBindHost(host: string): boolean {
  return CONTAINER_BIND_HOSTS.has(normalizeHost(host));
}

export function isContainerGatewayHost(host: string): boolean {
  return CONTAINER_GATEWAY_HOSTS.has(normalizeHost(host));
}

export function resolveLoopbackProbeHost(host: string): string {
  const normalized = normalizeHost(host);
  if (normalized === "0.0.0.0") {
    return "127.0.0.1";
  }
  if (normalized === "::") {
    return "::1";
  }
  return normalized;
}

export function isContainerModeEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return parseBoolean(env["DAYSPLICE_CONTAINER_MODE"], false);
}

export function assertLoopbackHost(
  host: string,
  options?: { readonly allowContainerBind?: boolean },
): string {
  const normalized = normalizeHost(host);
  if (LOOPBACK_HOSTS.has(normalized)) {
    return normalized;
  }
  if (options?.allowContainerBind === true && CONTAINER_BIND_HOSTS.has(normalized)) {
    return normalized;
  }
  throw new Error(
    options?.allowContainerBind === true
      ? `Daysplice in container mode only binds to loopback or container wildcard hosts (127.0.0.1, localhost, ::1, 0.0.0.0, ::). Received: "${host}".`
      : `Daysplice only binds to loopback hosts (127.0.0.1, localhost, ::1). Received: "${host}".`,
  );
}

export function assertValidPort(port: number): number {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid port "${String(port)}": expected an integer from 0 to 65535.`);
  }
  return port;
}

export function assertValidTimeZone(timeZone: string): string {
  return assertValidReportingTimeZone(timeZone);
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  return assertValidPort(parsed);
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Invalid boolean environment value: "${raw}".`);
}

export function getDefaultReportingTimeZone(): string {
  const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return resolved && resolved.length > 0 ? resolved : "UTC";
}

export function stripTrailingSlashes(pathname: string): string {
  let end = pathname.length;
  while (end > 0 && pathname.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === pathname.length ? pathname : pathname.slice(0, end);
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function assertLoopbackActivityWatchUrl(
  rawUrl: string,
  options?: { readonly allowContainerGateway?: boolean },
): string {
  const allowContainerGateway = options?.allowContainerGateway === true;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || hasControlCharacters(trimmed)) {
    throw new Error("Invalid ActivityWatch URL: expected a loopback http:// or https:// URL.");
  }

  if (/%2f|%5c|%2e/i.test(trimmed) || trimmed.includes("\\")) {
    throw new Error("ActivityWatch URL pathname must not contain encoded slashes or traversal segments.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid ActivityWatch URL "${trimmed}": expected a valid loopback http:// or https:// URL.`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid ActivityWatch URL protocol "${parsed.protocol}": only http: and https: are allowed.`,
    );
  }

  const allowedHost =
    isLoopbackHost(parsed.hostname) ||
    (allowContainerGateway && isContainerGatewayHost(parsed.hostname));
  if (!allowedHost) {
    throw new Error(
      allowContainerGateway
        ? `ActivityWatch URL must target a loopback or container host-gateway host (127.0.0.1, localhost, ::1, host.docker.internal, host.containers.internal). Received hostname: "${parsed.hostname}".`
        : `ActivityWatch URL must target a loopback host (127.0.0.1, localhost, ::1). Received hostname: "${parsed.hostname}".`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("ActivityWatch URL must not include embedded credentials.");
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error("ActivityWatch URL must not include a query string or fragment.");
  }

  if (/%2f|%5c|%2e/i.test(parsed.pathname) || parsed.pathname.includes("\\")) {
    throw new Error("ActivityWatch URL pathname must not contain encoded slashes or traversal segments.");
  }

  const rawPathStart = trimmed.indexOf("/", trimmed.indexOf("://") + 3);
  if (rawPathStart !== -1 && trimmed.slice(rawPathStart).split("/").includes("..")) {
    throw new Error("ActivityWatch URL pathname must not contain traversal segments.");
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    throw new Error("ActivityWatch URL pathname contains malformed percent-encoding.");
  }

  if (decodedPathname.split("/").includes("..") || decodedPathname.includes("\\")) {
    throw new Error("ActivityWatch URL pathname must not contain traversal segments.");
  }

  const normalizedPathname = stripTrailingSlashes(parsed.pathname);
  return `${parsed.origin}${normalizedPathname}`;
}

export function assertSafeActivityWatchPath(
  rawPath: string,
  kind: "buckets" | "events-template",
): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || !trimmed.startsWith("/")) {
    throw new Error(`Invalid ActivityWatch ${kind} path: must start with "/".`);
  }

  if (
    hasControlCharacters(trimmed) ||
    trimmed.includes("\\") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("//") ||
    trimmed.includes("://") ||
    trimmed.includes("..") ||
    /%2f|%5c|%2e/i.test(trimmed)
  ) {
    throw new Error(`Invalid ActivityWatch ${kind} path: disallowed characters or traversal.`);
  }

  if (kind === "buckets") {
    if (trimmed.includes("{") || trimmed.includes("}")) {
      throw new Error("ActivityWatch buckets path must not contain template placeholders.");
    }
    return trimmed;
  }

  const placeholderMatches = trimmed.match(/\{bucketId\}/g) ?? [];
  const otherBraces = trimmed.replace("{bucketId}", "");
  const isCompleteSegment =
    trimmed.includes("/{bucketId}/") || trimmed.endsWith("/{bucketId}");
  if (
    placeholderMatches.length !== 1 ||
    otherBraces.includes("{") ||
    otherBraces.includes("}") ||
    !isCompleteSegment
  ) {
    throw new Error(
      'ActivityWatch events path template must contain "{bucketId}" exactly once as a complete path segment.',
    );
  }

  return trimmed;
}

function normalizeOptionalSecret(raw: string | undefined, label: string): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (/\r|\n/.test(raw)) {
    throw new Error(`${label} must not contain CR or LF characters.`);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  return assertIntInRange(parsed, name, min, max);
}

function assertIntInRange(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(
      `Invalid ${name} "${String(value)}": expected an integer from ${String(min)} to ${String(max)}.`,
    );
  }
  return value;
}

export interface LocalConfigFileData {
  readonly reportingTimeZone?: string;
  readonly activityWatchUrl?: string;
  readonly activityWatchApiKey?: string;
  readonly mcpTokens?: readonly McpTokenConfigInput[];
  readonly icons?: PartialIconSettingsV1;
  readonly review?: PartialReviewSettingsV1;
  readonly ai?: LocalAiConfigFileData;
}

export const MAX_LOCAL_CONFIG_FILE_BYTES = 1_048_576;

export function readOwnerOnlyFileUtf8(
  filePath: string,
  label: string,
  maxBytes: number,
  required: boolean,
): string | null {
  // On platforms without O_NOFOLLOW (e.g. Windows), explicitly reject symlinks via lstat first
  if (fs.constants.O_NOFOLLOW === undefined) {
    try {
      if (fs.lstatSync(filePath).isSymbolicLink()) {
        throw new Error(`${label} must not be a symbolic link: "${filePath}".`);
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
    fd = fs.openSync(filePath, openFlags);
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "";
    if (code === "ENOENT") {
      if (required) {
        throw new Error(`Configured ${label} was not found: "${filePath}".`, { cause: error });
      }
      return null;
    }
    if (code === "ELOOP") {
      throw new Error(`${label} must not be a symbolic link: "${filePath}".`, { cause: error });
    }
    throw new Error(`Unable to open ${label}: "${filePath}".`, { cause: error });
  }

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`${label} path must be a regular file: "${filePath}".`);
    }

    if (process.platform !== "win32") {
      if ((stat.mode & 0o077) !== 0) {
        throw new Error(
          `${label} "${filePath}" has overly broad permissions. Restrict it to owner-only access with "chmod 600".`,
        );
      }
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
        throw new Error(`${label} "${filePath}" must be owned by the current user.`);
      }
    }

    if (stat.size > maxBytes) {
      throw new Error(`${label} "${filePath}" exceeds the ${String(maxBytes)}-byte safety limit.`);
    }

    const chunkSize = 65_536;
    const chunks: Buffer[] = [];
    let totalRead = 0;
    while (true) {
      const remainingAllowance = maxBytes + 1 - totalRead;
      const toRead = Math.min(chunkSize, remainingAllowance);
      const chunkBuf = Buffer.allocUnsafe(toRead);
      const bytesRead = fs.readSync(fd, chunkBuf, 0, toRead, null);
      if (bytesRead === 0) {
        break;
      }
      totalRead += bytesRead;
      if (totalRead > maxBytes) {
        throw new Error(`${label} "${filePath}" exceeds the ${String(maxBytes)}-byte safety limit.`);
      }
      chunks.push(chunkBuf.subarray(0, bytesRead));
    }

    return Buffer.concat(chunks, totalRead).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

export function parseLocalConfigFileJson(rawText: string, filePath: string): LocalConfigFileData {
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    throw new Error(`Local config file "${filePath}" does not contain valid JSON.`);
  }

  const parsed = localConfigFileSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error(
      `Local config file "${filePath}" does not match the allowed schema (reportingTimeZone, activityWatchUrl, activityWatchApiKey, mcpTokens, icons, review, ai).`,
    );
  }

  const result: {
    reportingTimeZone?: string;
    activityWatchUrl?: string;
    activityWatchApiKey?: string;
    mcpTokens?: readonly McpTokenConfigInput[];
    icons?: PartialIconSettingsV1;
    review?: PartialReviewSettingsV1;
    ai?: LocalAiConfigFileData;
  } = {};
  if (parsed.data.reportingTimeZone !== undefined) {
    result.reportingTimeZone = parsed.data.reportingTimeZone;
  }
  if (parsed.data.activityWatchUrl !== undefined) {
    result.activityWatchUrl = parsed.data.activityWatchUrl;
  }
  if (parsed.data.activityWatchApiKey !== undefined) {
    result.activityWatchApiKey = parsed.data.activityWatchApiKey;
  }
  if (parsed.data.mcpTokens !== undefined) {
    result.mcpTokens = parsed.data.mcpTokens;
  }
  if (parsed.data.icons !== undefined) {
    const cleanIcons: {
      enabled?: boolean;
      fetchOnline?: boolean;
      source?: IconSourceV1;
    } = {};
    if (parsed.data.icons.enabled !== undefined) {
      cleanIcons.enabled = parsed.data.icons.enabled;
    }
    if (parsed.data.icons.fetchOnline !== undefined) {
      cleanIcons.fetchOnline = parsed.data.icons.fetchOnline;
    }
    if (parsed.data.icons.source !== undefined) {
      cleanIcons.source = parsed.data.icons.source;
    }
    if (Object.keys(cleanIcons).length > 0) {
      result.icons = cleanIcons;
    }
  }
  if (parsed.data.review?.foldGapsUnderSeconds !== undefined) {
    result.review = { foldGapsUnderSeconds: parsed.data.review.foldGapsUnderSeconds };
  }
  if (parsed.data.ai !== undefined) {
    result.ai = parsed.data.ai;
  }
  return result;
}

export function resolveLocalConfigPath(
  explicitPath: string | undefined,
  dataDir: string,
  cwd: string,
): { readonly configPath: string; readonly isExplicit: boolean } {
  const trimmed = explicitPath?.trim();
  const isExplicit = trimmed !== undefined && trimmed.length > 0;
  return {
    configPath: isExplicit ? path.resolve(cwd, trimmed) : path.join(dataDir, "config.json"),
    isExplicit,
  };
}

function loadLocalConfigFile(
  configPath: string,
  isExplicit: boolean,
): LocalConfigFileData {
  const rawText = readOwnerOnlyFileUtf8(
    configPath,
    "Local config file",
    MAX_LOCAL_CONFIG_FILE_BYTES,
    isExplicit,
  );
  if (rawText === null) {
    return {};
  }

  return parseLocalConfigFileJson(rawText, configPath);
}

function parseOptionalBooleanEnv(raw: string | undefined, envName: string): boolean | undefined {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Invalid boolean environment value for ${envName}: "${raw}".`);
}

function parseOptionalIconSourceEnv(
  raw: string | undefined,
  envName: string,
): IconSourceV1 | undefined {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const parsed = iconSourceV1Schema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new Error(
      `Invalid icon source environment value for ${envName}: "${raw}". Expected auto, duckduckgo, or google.`,
    );
  }
  return parsed.data;
}

export function resolvePinnedIconOverrides(
  overrides: PartialIconSettingsV1 | undefined,
  env: Readonly<Record<string, string | undefined>>,
): PartialIconSettingsV1 {
  const envEnabled = parseOptionalBooleanEnv(
    env["DAYSPLICE_ICONS_ENABLED"],
    "DAYSPLICE_ICONS_ENABLED",
  );
  const envFetchOnline = parseOptionalBooleanEnv(
    env["DAYSPLICE_ICONS_FETCH_ONLINE"],
    "DAYSPLICE_ICONS_FETCH_ONLINE",
  );
  const envSource = parseOptionalIconSourceEnv(
    env["DAYSPLICE_ICONS_SOURCE"],
    "DAYSPLICE_ICONS_SOURCE",
  );

  const pinned: {
    enabled?: boolean;
    fetchOnline?: boolean;
    source?: IconSourceV1;
  } = {};
  const enabled = overrides?.enabled ?? envEnabled;
  if (enabled !== undefined) {
    pinned.enabled = enabled;
  }
  const fetchOnline = overrides?.fetchOnline ?? envFetchOnline;
  if (fetchOnline !== undefined) {
    pinned.fetchOnline = fetchOnline;
  }
  const source = overrides?.source ?? envSource;
  if (source !== undefined) {
    pinned.source = source;
  }
  return pinned;
}

export function applyIconSettingsPrecedence(
  pinnedOverrides: PartialIconSettingsV1,
  localConfigIcons: PartialIconSettingsV1 | undefined,
): IconSettingsV1 {
  return {
    enabled:
      pinnedOverrides.enabled ?? localConfigIcons?.enabled ?? DEFAULT_ICON_SETTINGS_V1.enabled,
    fetchOnline:
      pinnedOverrides.fetchOnline ??
      localConfigIcons?.fetchOnline ??
      DEFAULT_ICON_SETTINGS_V1.fetchOnline,
    source: pinnedOverrides.source ?? localConfigIcons?.source ?? DEFAULT_ICON_SETTINGS_V1.source,
  };
}

export function resolveIconSettings(
  overrides: PartialIconSettingsV1 | undefined,
  localConfigIcons: PartialIconSettingsV1 | undefined,
  env: Readonly<Record<string, string | undefined>>,
): IconSettingsV1 {
  const pinned = resolvePinnedIconOverrides(overrides, env);
  return applyIconSettingsPrecedence(pinned, localConfigIcons);
}

export function resolvePinnedReviewOverrides(
  overrides: PartialReviewSettingsV1 | undefined,
): PartialReviewSettingsV1 {
  const foldGapsUnderSeconds =
    overrides?.foldGapsUnderSeconds !== undefined
      ? foldGapsUnderSecondsV1Schema.parse(overrides.foldGapsUnderSeconds)
      : undefined;
  return foldGapsUnderSeconds !== undefined ? { foldGapsUnderSeconds } : {};
}

export function applyReviewSettingsPrecedence(
  pinnedOverrides: PartialReviewSettingsV1,
  localConfigReview: PartialReviewSettingsV1 | undefined,
): ReviewSettingsV1 {
  return {
    foldGapsUnderSeconds:
      pinnedOverrides.foldGapsUnderSeconds ??
      localConfigReview?.foldGapsUnderSeconds ??
      DEFAULT_REVIEW_SETTINGS_V1.foldGapsUnderSeconds,
  };
}

function resolveActivityWatchAdapterConfig(
  overrides: Partial<ActivityWatchAdapterConfig> | undefined,
  env: Readonly<Record<string, string | undefined>>,
): ActivityWatchAdapterConfig {
  const bucketsPath = assertSafeActivityWatchPath(
    overrides?.bucketsPath ?? env["DAYSPLICE_AW_BUCKETS_PATH"] ?? DEFAULT_AW_BUCKETS_PATH,
    "buckets",
  );
  const bucketEventsPathTemplate = assertSafeActivityWatchPath(
    overrides?.bucketEventsPathTemplate ??
      env["DAYSPLICE_AW_EVENTS_PATH_TEMPLATE"] ??
      DEFAULT_AW_EVENTS_PATH_TEMPLATE,
    "events-template",
  );
  const maxRangeMs = assertIntInRange(
    overrides?.maxRangeMs ??
      parsePositiveInt(
        env["DAYSPLICE_AW_MAX_RANGE_MS"],
        DEFAULT_AW_MAX_RANGE_MS,
        "DAYSPLICE_AW_MAX_RANGE_MS",
        1000,
        MAX_AW_RANGE_MS,
      ),
    "activityWatch.maxRangeMs",
    1000,
    MAX_AW_RANGE_MS,
  );
  const chunkDurationMs = assertIntInRange(
    overrides?.chunkDurationMs ??
      parsePositiveInt(
        env["DAYSPLICE_AW_CHUNK_MS"],
        DEFAULT_AW_CHUNK_DURATION_MS,
        "DAYSPLICE_AW_CHUNK_MS",
        1000,
        MAX_AW_RANGE_MS,
      ),
    "activityWatch.chunkDurationMs",
    1000,
    MAX_AW_RANGE_MS,
  );
  const minChunkDurationMs = assertIntInRange(
    overrides?.minChunkDurationMs ??
      parsePositiveInt(
        env["DAYSPLICE_AW_MIN_CHUNK_MS"],
        DEFAULT_AW_MIN_CHUNK_DURATION_MS,
        "DAYSPLICE_AW_MIN_CHUNK_MS",
        1000,
        MAX_AW_RANGE_MS,
      ),
    "activityWatch.minChunkDurationMs",
    1000,
    MAX_AW_RANGE_MS,
  );
  const maxEventsPerRequest = assertIntInRange(
    overrides?.maxEventsPerRequest ??
      parsePositiveInt(
        env["DAYSPLICE_AW_MAX_EVENTS"],
        DEFAULT_AW_MAX_EVENTS_PER_REQUEST,
        "DAYSPLICE_AW_MAX_EVENTS",
        1,
        MAX_AW_EVENTS_PER_REQUEST,
      ),
    "activityWatch.maxEventsPerRequest",
    1,
    MAX_AW_EVENTS_PER_REQUEST,
  );
  const maxRequestsPerBucket = assertIntInRange(
    overrides?.maxRequestsPerBucket ??
      parsePositiveInt(
        env["DAYSPLICE_AW_MAX_REQUESTS"],
        DEFAULT_AW_MAX_REQUESTS_PER_BUCKET,
        "DAYSPLICE_AW_MAX_REQUESTS",
        1,
        MAX_AW_REQUESTS_PER_BUCKET,
      ),
    "activityWatch.maxRequestsPerBucket",
    1,
    MAX_AW_REQUESTS_PER_BUCKET,
  );
  const requestTimeoutMs = assertIntInRange(
    overrides?.requestTimeoutMs ??
      parsePositiveInt(
        env["DAYSPLICE_AW_TIMEOUT_MS"],
        DEFAULT_AW_REQUEST_TIMEOUT_MS,
        "DAYSPLICE_AW_TIMEOUT_MS",
        50,
        MAX_AW_REQUEST_TIMEOUT_MS,
      ),
    "activityWatch.requestTimeoutMs",
    50,
    MAX_AW_REQUEST_TIMEOUT_MS,
  );

  if (minChunkDurationMs > chunkDurationMs) {
    throw new RangeError(
      `Invalid ActivityWatch chunk bounds: minChunkDurationMs (${String(minChunkDurationMs)}) must be <= chunkDurationMs (${String(chunkDurationMs)}).`,
    );
  }

  if (chunkDurationMs > maxRangeMs) {
    throw new RangeError(
      `Invalid ActivityWatch chunk bounds: chunkDurationMs (${String(chunkDurationMs)}) must be <= maxRangeMs (${String(maxRangeMs)}).`,
    );
  }

  return {
    bucketsPath,
    bucketEventsPathTemplate,
    chunkDurationMs,
    minChunkDurationMs,
    maxEventsPerRequest,
    maxRequestsPerBucket,
    maxRangeMs,
    requestTimeoutMs,
  };
}

function resolveRollupConfig(
  overrides: Partial<RollupConfig> | undefined,
  env: Readonly<Record<string, string | undefined>>,
): RollupConfig {
  const maxChunksPerRequest = assertIntInRange(
    overrides?.maxChunksPerRequest ??
      parsePositiveInt(
        env["DAYSPLICE_ROLLUP_MAX_CHUNKS"],
        DEFAULT_ROLLUP_MAX_CHUNKS,
        "DAYSPLICE_ROLLUP_MAX_CHUNKS",
        1,
        MAX_ROLLUP_MAX_CHUNKS,
      ),
    "rollup.maxChunksPerRequest",
    1,
    MAX_ROLLUP_MAX_CHUNKS,
  );
  const cacheMaxEntries = assertIntInRange(
    overrides?.cacheMaxEntries ??
      parsePositiveInt(
        env["DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES"],
        DEFAULT_ROLLUP_CACHE_MAX_ENTRIES,
        "DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES",
        0,
        MAX_ROLLUP_CACHE_MAX_ENTRIES,
      ),
    "rollup.cacheMaxEntries",
    0,
    MAX_ROLLUP_CACHE_MAX_ENTRIES,
  );
  const cacheTtlMs = assertIntInRange(
    overrides?.cacheTtlMs ??
      parsePositiveInt(
        env["DAYSPLICE_ROLLUP_CACHE_TTL_MS"],
        DEFAULT_ROLLUP_CACHE_TTL_MS,
        "DAYSPLICE_ROLLUP_CACHE_TTL_MS",
        0,
        MAX_ROLLUP_CACHE_TTL_MS,
      ),
    "rollup.cacheTtlMs",
    0,
    MAX_ROLLUP_CACHE_TTL_MS,
  );

  return {
    maxChunksPerRequest,
    cacheMaxEntries,
    cacheTtlMs,
  };
}

function resolveMcpTokenConfigs(
  overrideTokens: readonly McpTokenConfigOrNormalized[] | undefined,
  localConfigTokens: readonly McpTokenConfigInput[] | undefined,
  env: Readonly<Record<string, string | undefined>>,
): readonly NormalizedMcpTokenRecord[] {
  if (overrideTokens !== undefined) {
    return normalizeMcpTokenConfigs(overrideTokens);
  }

  const combined: McpTokenConfigInput[] = [...(localConfigTokens ?? [])];
  const envToken = normalizeOptionalSecret(env["DAYSPLICE_MCP_TOKEN"], "MCP local token");
  if (envToken !== undefined) {
    const envScopes = parseMcpScopesEnv(env["DAYSPLICE_MCP_SCOPES"]);
    combined.push({
      id: "env-local",
      label: "Environment Local MCP Token",
      token: envToken,
      scopes: [...envScopes],
    });
  }

  return normalizeMcpTokenConfigs(combined);
}

export function resolveAiServerConfig(
  localConfigAi: LocalAiConfigFileData | undefined,
  overrideAi?: LocalAiConfigFileData,
): AiServerConfig {
  const merged = {
    enabled:
      overrideAi?.enabled ?? localConfigAi?.enabled ?? DEFAULT_AI_PROVIDER_SETTINGS_V1.enabled,
    activeProvider:
      overrideAi?.activeProvider !== undefined
        ? overrideAi.activeProvider
        : localConfigAi?.activeProvider !== undefined
          ? localConfigAi.activeProvider
          : DEFAULT_AI_PROVIDER_SETTINGS_V1.activeProvider,
    timeoutMs:
      overrideAi?.timeoutMs ?? localConfigAi?.timeoutMs ?? AI_DEFAULT_TIMEOUT_MS,
  };

  const executablePaths = {} as Record<AiProviderIdV1, string | null>;
  const allowedModels = {} as Record<AiProviderIdV1, readonly string[]>;
  const providerPrefs = {} as Record<
    AiProviderIdV1,
    { readonly model: AiModelIdV1; readonly effort: AiEffortLevelV1 }
  >;

  for (const id of AI_PROVIDER_IDS) {
    const catalog = DEFAULT_AI_PROVIDER_CATALOG_V1[id];
    const fileEntry = localConfigAi?.providers?.[id];
    const overrideEntry = overrideAi?.providers?.[id];

    const rawPath = overrideEntry?.executablePath ?? fileEntry?.executablePath;
    executablePaths[id] = rawPath !== undefined && rawPath.trim().length > 0 ? rawPath.trim() : null;

    const extraModels = overrideEntry?.allowedModels ?? fileEntry?.allowedModels ?? [];
    const dedupedModels: string[] = [];
    for (const model of [...catalog.allowedModels, ...extraModels]) {
      if (!dedupedModels.includes(model)) {
        dedupedModels.push(model);
      }
    }
    allowedModels[id] = dedupedModels;

    const configuredModel = overrideEntry?.model ?? fileEntry?.model ?? "default";
    const effectiveModel = dedupedModels.includes(configuredModel) ? configuredModel : "default";
    const configuredEffort = overrideEntry?.effort ?? fileEntry?.effort ?? "default";
    const effectiveEffort = catalog.allowedEfforts.includes(configuredEffort)
      ? configuredEffort
      : "default";

    providerPrefs[id] = {
      model: effectiveModel,
      effort: effectiveEffort,
    };
  }

  return {
    autopilot: overrideAi?.autopilot ?? localConfigAi?.autopilot,
    settings: {
      enabled: merged.enabled,
      activeProvider: merged.activeProvider,
      timeoutMs: merged.timeoutMs,
      providers: providerPrefs,
    },
    executablePaths,
    allowedModels,
  };
}

export function toPublicServerConfig(config: ServerConfig): PublicServerConfig {
  const {
    activityWatchApiKey,
    uiBootstrapSecret: _uiBootstrapSecret,
    mcpTokens,
    ai,
    aiOverrides: _aiOverrides,
    ...rest
  } = config;
  return {
    ...rest,
    hasActivityWatchApiKey: activityWatchApiKey !== undefined,
    mcpTokenCount: mcpTokens.length,
    ai: {
      enabled: ai.settings.enabled,
      activeProvider: ai.settings.activeProvider,
      timeoutMs: ai.settings.timeoutMs,
      providers: {
        claude: { ...ai.settings.providers.claude },
        codex: { ...ai.settings.providers.codex },
        agy: { ...ai.settings.providers.agy },
        opencode: { ...ai.settings.providers.opencode },
      },
    },
  };
}

function parseStrictBooleanEnv(raw: string | undefined, envName: string, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new Error(`Invalid ${envName}: expected "true" or "false".`);
}

export function resolveServerConfig(
  overrides: ServerConfigOverrides = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): ServerConfig {
  const containerMode = overrides.containerMode ?? isContainerModeEnabled(env);
  const host = assertLoopbackHost(overrides.host ?? env["DAYSPLICE_HOST"] ?? "127.0.0.1", {
    allowContainerBind: containerMode,
  });
  const port = assertValidPort(overrides.port ?? parsePort(env["DAYSPLICE_PORT"], 43110));
  const dataDir = path.resolve(cwd, overrides.dataDir ?? env["DAYSPLICE_DATA_DIR"] ?? "data");

  const { configPath, isExplicit } = resolveLocalConfigPath(
    overrides.localConfigPath ?? env["DAYSPLICE_CONFIG_PATH"],
    dataDir,
    cwd,
  );
  const localConfig = loadLocalConfigFile(configPath, isExplicit);

  const configuredClientDir = overrides.clientDistDir ?? env["DAYSPLICE_CLIENT_DIST_DIR"];
  const clientDistDir =
    configuredClientDir !== undefined
      ? path.resolve(cwd, configuredClientDir)
      : path.join(PACKAGE_ROOT, "dist", "client");

  const serveClient = overrides.serveClient ?? parseBoolean(env["DAYSPLICE_SERVE_CLIENT"], true);
  const envTimeZone =
    env["DAYSPLICE_TIMEZONE"] !== undefined && env["DAYSPLICE_TIMEZONE"].trim() !== ""
      ? env["DAYSPLICE_TIMEZONE"]
      : undefined;
  const reportingTimeZone = assertValidTimeZone(
    overrides.reportingTimeZone ??
      envTimeZone ??
      localConfig.reportingTimeZone ??
      getDefaultReportingTimeZone(),
  );
  const activityWatchUrl = assertLoopbackActivityWatchUrl(
    overrides.activityWatchUrl ??
      env["DAYSPLICE_AW_URL"] ??
      localConfig.activityWatchUrl ??
      "http://127.0.0.1:5600",
    { allowContainerGateway: containerMode },
  );
  const activityWatchApiKey = normalizeOptionalSecret(
    overrides.activityWatchApiKey ??
      env["DAYSPLICE_AW_API_KEY"] ??
      localConfig.activityWatchApiKey,
    "ActivityWatch API key",
  );
  const uiBootstrapSecret = normalizeOptionalSecret(
    overrides.uiBootstrapSecret ?? env["DAYSPLICE_UI_BOOTSTRAP_SECRET"],
    "UI bootstrap secret",
  );
  const mcpTokens = resolveMcpTokenConfigs(overrides.mcpTokens, localConfig.mcpTokens, env);
  const mcpProposalTtlMs = assertIntInRange(
    overrides.mcpProposalTtlMs ??
      parsePositiveInt(
        env["DAYSPLICE_MCP_PROPOSAL_TTL_MS"],
        MCP_DEFAULT_PROPOSAL_TTL_MS,
        "DAYSPLICE_MCP_PROPOSAL_TTL_MS",
        MCP_MIN_PROPOSAL_TTL_MS,
        MCP_MAX_PROPOSAL_TTL_MS,
      ),
    "mcpProposalTtlMs",
    MCP_MIN_PROPOSAL_TTL_MS,
    MCP_MAX_PROPOSAL_TTL_MS,
  );
  const mcpAllowWriteProposals =
    overrides.mcpAllowWriteProposals ??
    parseStrictBooleanEnv(
      env["DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS"],
      "DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS",
      false,
    );
  const iconOverrides = resolvePinnedIconOverrides(overrides.icons, env);
  const icons = applyIconSettingsPrecedence(iconOverrides, localConfig.icons);
  const reviewOverrides = resolvePinnedReviewOverrides(overrides.review);
  const review = applyReviewSettingsPrecedence(reviewOverrides, localConfig.review);
  const ai = resolveAiServerConfig(localConfig.ai, overrides.ai);
  const activityWatch = resolveActivityWatchAdapterConfig(overrides.activityWatch, env);
  const rollup = resolveRollupConfig(overrides.rollup, env);
  const appVersion = overrides.appVersion ?? env["npm_package_version"] ?? PACKAGE_VERSION;
  const logger = overrides.logger ?? parseBoolean(env["DAYSPLICE_LOG"], false);
  const now = overrides.now ?? (() => new Date());

  const resolved: ServerConfig = {
    host,
    port,
    containerMode,
    dataDir,
    configPath,
    clientDistDir,
    serveClient,
    reportingTimeZone,
    activityWatchUrl,
    ...(activityWatchApiKey !== undefined ? { activityWatchApiKey } : {}),
    ...(uiBootstrapSecret !== undefined ? { uiBootstrapSecret } : {}),
    mcpTokens,
    mcpProposalTtlMs,
    mcpAllowWriteProposals,
    icons,
    iconOverrides,
    review,
    reviewOverrides,
    ai,
    ...(overrides.ai !== undefined ? { aiOverrides: overrides.ai } : {}),
    activityWatch,
    rollup,
    appVersion,
    logger,
    now,
  };
  Object.defineProperty(resolved, RESOLVED_SERVER_CONFIG_TAG, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return resolved;
}
