import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  readonly clientDistDir: string;
  readonly serveClient: boolean;
  readonly reportingTimeZone: string;
  readonly activityWatchUrl: string;
  readonly appVersion: string;
  readonly logger: boolean;
  readonly now: () => Date;
}

export type ServerConfigOverrides = Partial<ServerConfig>;

function findPackageRoot(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));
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
  return process.cwd();
}

const PACKAGE_ROOT = findPackageRoot();

function readPackageVersion(): string {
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

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, "");
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHost(host));
}

export function assertLoopbackHost(host: string): string {
  const normalized = normalizeHost(host);
  if (!LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `Daysplice only binds to loopback hosts (127.0.0.1, localhost, ::1). Received: "${host}".`,
    );
  }
  return normalized;
}

export function assertValidPort(port: number): number {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`Invalid port "${String(port)}": expected an integer from 0 to 65535.`);
  }
  return port;
}

export function assertValidTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    throw new RangeError(`Invalid IANA reporting timezone: "${timeZone}".`);
  }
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

export function resolveServerConfig(
  overrides: ServerConfigOverrides = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): ServerConfig {
  const host = assertLoopbackHost(overrides.host ?? env["DAYSPLICE_HOST"] ?? "127.0.0.1");
  const port = assertValidPort(overrides.port ?? parsePort(env["DAYSPLICE_PORT"], 43110));
  const dataDir = path.resolve(cwd, overrides.dataDir ?? env["DAYSPLICE_DATA_DIR"] ?? "data");

  const configuredClientDir = overrides.clientDistDir ?? env["DAYSPLICE_CLIENT_DIST_DIR"];
  const clientDistDir =
    configuredClientDir !== undefined
      ? path.resolve(cwd, configuredClientDir)
      : path.join(PACKAGE_ROOT, "dist", "client");

  const serveClient = overrides.serveClient ?? parseBoolean(env["DAYSPLICE_SERVE_CLIENT"], true);
  const reportingTimeZone = assertValidTimeZone(
    overrides.reportingTimeZone ?? env["DAYSPLICE_TIMEZONE"] ?? getDefaultReportingTimeZone(),
  );
  const activityWatchUrl =
    overrides.activityWatchUrl ?? env["DAYSPLICE_AW_URL"] ?? "http://127.0.0.1:5600";
  const appVersion = overrides.appVersion ?? env["npm_package_version"] ?? PACKAGE_VERSION;
  const logger = overrides.logger ?? parseBoolean(env["DAYSPLICE_LOG"], false);
  const now = overrides.now ?? (() => new Date());

  return {
    host,
    port,
    dataDir,
    clientDistDir,
    serveClient,
    reportingTimeZone,
    activityWatchUrl,
    appVersion,
    logger,
    now,
  };
}
