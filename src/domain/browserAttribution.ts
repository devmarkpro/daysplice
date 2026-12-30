export const BROWSER_FAMILIES = [
  "chrome",
  "chromium",
  "firefox",
  "brave",
  "edge",
  "safari",
  "arc",
  "vivaldi",
  "opera",
  "zen",
  "orion",
  "generic",
] as const;

export type BrowserFamily = (typeof BROWSER_FAMILIES)[number];

export interface SanitizedWebUrl {
  /** Normalized host (lowercase, with non-default port if present), e.g. `docs.example.test`. */
  readonly site: string;
  /** Minimized `scheme://host/path` with credentials, query string, and fragment removed. */
  readonly url: string;
}

const MAX_RAW_URL_LENGTH = 8192;
const MAX_SANITIZED_URL_LENGTH = 512;
const MAX_HOSTNAME_LENGTH = 253;

const EXACT_APP_FAMILY_MAP: Readonly<Record<string, BrowserFamily>> = {
  // Chrome (macOS, Windows, Linux, Flatpak/bundle IDs)
  chrome: "chrome",
  "google chrome": "chrome",
  "google chrome canary": "chrome",
  "google chrome beta": "chrome",
  "google chrome dev": "chrome",
  "google-chrome": "chrome",
  "google-chrome-stable": "chrome",
  "google-chrome-beta": "chrome",
  "google-chrome-unstable": "chrome",
  "com.google.chrome": "chrome",
  "com.google.chrome.canary": "chrome",
  "com.google.chrome.beta": "chrome",
  "com.google.chrome.dev": "chrome",
  // Chromium
  chromium: "chromium",
  "chromium-browser": "chromium",
  "ungoogled chromium": "chromium",
  "ungoogled-chromium": "chromium",
  "org.chromium.chromium": "chromium",
  // Firefox family
  firefox: "firefox",
  "mozilla firefox": "firefox",
  "firefox developer edition": "firefox",
  "firefox nightly": "firefox",
  "firefox-esr": "firefox",
  "firefox-developer-edition": "firefox",
  "org.mozilla.firefox": "firefox",
  "org.mozilla.firefoxdeveloperedition": "firefox",
  "org.mozilla.nightly": "firefox",
  librewolf: "firefox",
  "io.gitlab.librewolf-community": "firefox",
  waterfox: "firefox",
  // Brave
  brave: "brave",
  "brave browser": "brave",
  "brave browser beta": "brave",
  "brave browser nightly": "brave",
  "brave-browser": "brave",
  "brave-browser-beta": "brave",
  "brave-browser-nightly": "brave",
  "com.brave.browser": "brave",
  // Edge
  edge: "edge",
  msedge: "edge",
  "microsoft edge": "edge",
  "microsoft edge beta": "edge",
  "microsoft edge dev": "edge",
  "microsoft edge canary": "edge",
  "microsoft-edge": "edge",
  "microsoft-edge-stable": "edge",
  "microsoft-edge-beta": "edge",
  "microsoft-edge-dev": "edge",
  "com.microsoft.edge": "edge",
  "com.microsoft.edgemac": "edge",
  // Safari
  safari: "safari",
  "safari technology preview": "safari",
  "com.apple.safari": "safari",
  "com.apple.safaritechnologypreview": "safari",
  // Arc
  arc: "arc",
  "arc browser": "arc",
  "company.thebrowser.browser": "arc",
  // Vivaldi
  vivaldi: "vivaldi",
  "vivaldi-stable": "vivaldi",
  "vivaldi-snapshot": "vivaldi",
  "com.vivaldi.vivaldi": "vivaldi",
  // Opera
  opera: "opera",
  "opera gx": "opera",
  "opera_gx": "opera",
  "opera beta": "opera",
  "opera air": "opera",
  "opera-stable": "opera",
  "com.opera.opera": "opera",
  // Zen
  zen: "zen",
  "zen browser": "zen",
  "zen-browser": "zen",
  "app.zen_browser.zen": "zen",
  "io.github.zen_browser.zen": "zen",
  // Orion
  orion: "orion",
  "orion rc": "orion",
  "orion browser": "orion",
  "com.kagi.kagimacos": "orion",
  // Generic synthetic/unspecified web browser
  "web browser": "generic",
};

const BUCKET_TOKEN_TO_FAMILY: Readonly<Record<string, BrowserFamily>> = {
  chromium: "chromium",
  chrome: "chrome",
  firefox: "firefox",
  librewolf: "firefox",
  waterfox: "firefox",
  brave: "brave",
  msedge: "edge",
  edge: "edge",
  safari: "safari",
  vivaldi: "vivaldi",
  opera: "opera",
  orion: "orion",
  zen: "zen",
  arc: "arc",
};

function hasPrefixToken(value: string, prefix: string): boolean {
  if (!value.startsWith(prefix)) {
    return false;
  }
  if (value.length === prefix.length) {
    return true;
  }
  const next = value[prefix.length];
  return next === " " || next === "-" || next === "_" || next === ".";
}

function extractAppBaseName(rawApp: string): string {
  const trimmed = rawApp.trim();
  const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  let base = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  base = base.toLowerCase().trim();

  for (const suffix of [".exe", ".app", ".bin"]) {
    if (base.endsWith(suffix) && base.length > suffix.length) {
      base = base.slice(0, -suffix.length);
    }
  }
  return base.trim();
}

/**
 * Maps a foreground window application or process name across macOS, Windows, and Linux
 * to a canonical browser family, or `null` if the application is not a recognized browser.
 */
export function detectBrowserFamilyFromApp(appName: string): BrowserFamily | null {
  const normalized = extractAppBaseName(appName);
  if (normalized.length === 0) {
    return null;
  }

  const exact = EXACT_APP_FAMILY_MAP[normalized];
  if (exact !== undefined) {
    return exact;
  }

  // Handle OS channel/profile variants while requiring an explicit delimiter boundary
  // so non-browser apps (e.g. "Operations Console", "Operator", "Bravely") never match.
  if (hasPrefixToken(normalized, "chromium")) {
    return "chromium";
  }
  if (hasPrefixToken(normalized, "google chrome") || hasPrefixToken(normalized, "google-chrome")) {
    return "chrome";
  }
  if (hasPrefixToken(normalized, "firefox") || hasPrefixToken(normalized, "mozilla firefox")) {
    return "firefox";
  }
  if (hasPrefixToken(normalized, "brave")) {
    return "brave";
  }
  if (
    hasPrefixToken(normalized, "microsoft edge") ||
    hasPrefixToken(normalized, "microsoft-edge")
  ) {
    return "edge";
  }
  if (hasPrefixToken(normalized, "vivaldi")) {
    return "vivaldi";
  }
  if (hasPrefixToken(normalized, "opera")) {
    return "opera";
  }
  return null;
}

function matchBucketTokens(text: string): BrowserFamily | null {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
  // Scan left-to-right so the browser token in the watcher prefix (e.g. aw-watcher-web-firefox_chrome-work)
  // always takes precedence over later profile names.
  for (const token of tokens) {
    const family = BUCKET_TOKEN_TO_FAMILY[token];
    if (family !== undefined) {
      return family;
    }
  }
  return null;
}

/**
 * Detects the browser family of an ActivityWatch `web.tab.current` bucket across
 * standard and multi-profile naming schemes (e.g. `aw-watcher-web-chrome_<host>`,
 * `aw-watcher-web-chrome-work_<host>`, `aw-watcher-web-firefox_profile2_<host>`).
 * Checks `client` first and strips any trailing `_<hostname>` before inspecting `bucketId`
 * so hostname tokens (such as `arc-laptop`) never cause false browser matches.
 */
export function detectBrowserFamilyFromBucket(
  bucketId: string,
  client?: string,
  hostname?: string,
): BrowserFamily {
  if (client !== undefined && client.trim().length > 0) {
    const fromClient = matchBucketTokens(client);
    if (fromClient !== null) {
      return fromClient;
    }
  }

  let candidateId = bucketId.trim();
  if (hostname !== undefined && hostname.length > 0) {
    const hostSuffix = `_${hostname}`;
    if (candidateId.toLowerCase().endsWith(hostSuffix.toLowerCase())) {
      candidateId = candidateId.slice(0, -hostSuffix.length);
    }
  } else {
    const lastUnderscore = candidateId.lastIndexOf("_");
    if (lastUnderscore > 0) {
      candidateId = candidateId.slice(0, lastUnderscore);
    }
  }

  const fromBucket = matchBucketTokens(candidateId);
  return fromBucket ?? "generic";
}

function hasControlOrWhitespace(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function truncateSafe(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  let end = maxLength;
  const lastCode = value.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return value.slice(0, end);
}

function parseOptionalPort(rawPort: string): string | null | "invalid" {
  if (rawPort.length === 0) {
    return null;
  }
  if (rawPort.length > 5) {
    return "invalid";
  }
  for (let index = 0; index < rawPort.length; index += 1) {
    const code = rawPort.charCodeAt(index);
    if (code < 0x30 || code > 0x39) {
      return "invalid";
    }
  }
  const num = Number(rawPort);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    return "invalid";
  }
  return String(num);
}

function isValidIpv4Decimal(value: string): boolean {
  const octets = value.split(".");
  if (octets.length !== 4) {
    return false;
  }
  for (const octet of octets) {
    if (octet.length === 0 || octet.length > 3) {
      return false;
    }
    if (octet.length > 1 && octet.startsWith("0")) {
      return false;
    }
    for (const ch of octet) {
      if (ch < "0" || ch > "9") {
        return false;
      }
    }
    if (Number(octet) > 255) {
      return false;
    }
  }
  return true;
}

function countIpv6Hextets(part: string, allowIpv4Tail: boolean): number | null {
  if (part.length === 0) {
    return 0;
  }
  const groups = part.split(":");
  let count = 0;
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index] ?? "";
    const isLast = index === groups.length - 1;
    if (isLast && allowIpv4Tail && group.includes(".")) {
      if (!isValidIpv4Decimal(group)) {
        return null;
      }
      count += 2;
      continue;
    }
    if (group.length === 0 || group.length > 4) {
      return null;
    }
    for (const ch of group) {
      const isHex =
        (ch >= "0" && ch <= "9") ||
        (ch >= "a" && ch <= "f") ||
        (ch >= "A" && ch <= "F");
      if (!isHex) {
        return null;
      }
    }
    count += 1;
  }
  return count;
}

function isValidIpv6Literal(inner: string): boolean {
  if (inner.length < 2 || inner.length > 45 || !inner.includes(":")) {
    return false;
  }
  const doubleColonIdx = inner.indexOf("::");
  if (doubleColonIdx >= 0) {
    if (inner.indexOf("::", doubleColonIdx + 2) >= 0) {
      return false;
    }
    const leftCount = countIpv6Hextets(inner.slice(0, doubleColonIdx), false);
    const rightCount = countIpv6Hextets(inner.slice(doubleColonIdx + 2), true);
    if (leftCount === null || rightCount === null) {
      return false;
    }
    return leftCount + rightCount < 8;
  }
  return countIpv6Hextets(inner, true) === 8;
}

function normalizeDnsOrIpv4Host(rawHost: string): string | null {
  let host = rawHost.toLowerCase();
  if (host.endsWith(".") && host.length > 1) {
    host = host.slice(0, -1);
  }
  if (host.length === 0 || host.length > MAX_HOSTNAME_LENGTH) {
    return null;
  }
  if (host.startsWith(".") || host.includes("..")) {
    return null;
  }
  for (let index = 0; index < host.length; index += 1) {
    const code = host.charCodeAt(index);
    const isAllowedAscii =
      (code >= 0x30 && code <= 0x39) || // 0-9
      (code >= 0x61 && code <= 0x7a) || // a-z
      code === 0x2d || // -
      code === 0x2e || // .
      code === 0x5f; // _
    // Allow non-ASCII IDN host labels (> 0x7f) while rejecting ASCII punctuation/delimiters
    if (!isAllowedAscii && code <= 0x7f) {
      return null;
    }
  }
  const labels = host.split(".");
  for (const label of labels) {
    if (label.length === 0 || label.startsWith("-") || label.endsWith("-")) {
      return null;
    }
  }
  return host;
}

/**
 * Pure, data-minimizing sanitizer for browser watcher URLs:
 * - Accepts ONLY `http:` and `https:` URLs with a valid hostname.
 * - Strips userinfo credentials (`user:pass@`), query strings (`?...`), and fragments (`#...`)
 *   by default before matching or preview.
 * - Returns `null` for missing, empty, malformed, private/incognito, or non-web URLs
 *   (`about:`, `chrome:`, `edge:`, `file:`, extensions, `javascript:`, `data:`, etc.).
 * - Never infers a URL from a window title.
 */
export function sanitizeWebUrl(
  rawUrl: string | null | undefined,
  options?: { readonly incognito?: boolean },
): SanitizedWebUrl | null {
  if (options?.incognito === true || typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_RAW_URL_LENGTH) {
    return null;
  }
  if (hasControlOrWhitespace(trimmed)) {
    return null;
  }

  const schemeSep = trimmed.indexOf("://");
  if (schemeSep <= 0) {
    return null;
  }

  const scheme = trimmed.slice(0, schemeSep).toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    return null;
  }

  const afterScheme = trimmed.slice(schemeSep + 3);
  const queryIdx = afterScheme.indexOf("?");
  const hashIdx = afterScheme.indexOf("#");
  let cutIdx = afterScheme.length;
  if (queryIdx >= 0 && queryIdx < cutIdx) {
    cutIdx = queryIdx;
  }
  if (hashIdx >= 0 && hashIdx < cutIdx) {
    cutIdx = hashIdx;
  }

  const withoutQueryAndHash = afterScheme.slice(0, cutIdx);
  const slashIdx = withoutQueryAndHash.indexOf("/");
  const authority = slashIdx >= 0 ? withoutQueryAndHash.slice(0, slashIdx) : withoutQueryAndHash;
  const rawPath = slashIdx >= 0 ? withoutQueryAndHash.slice(slashIdx) : "/";

  if (authority.length === 0 || authority.includes("\\")) {
    return null;
  }

  // Strip embedded credentials (user:pass@) so secrets never propagate
  const atIdx = authority.lastIndexOf("@");
  const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
  if (hostPort.length === 0) {
    return null;
  }

  let normalizedHost: string;
  let port: string | null;

  if (hostPort.startsWith("[")) {
    const closeBracket = hostPort.indexOf("]");
    if (closeBracket < 0) {
      return null;
    }
    const ipv6Inner = hostPort.slice(1, closeBracket);
    if (!isValidIpv6Literal(ipv6Inner)) {
      return null;
    }
    normalizedHost = `[${ipv6Inner.toLowerCase()}]`;
    const rest = hostPort.slice(closeBracket + 1);
    if (rest.length === 0) {
      port = null;
    } else if (rest.startsWith(":")) {
      const parsedPort = parseOptionalPort(rest.slice(1));
      if (parsedPort === "invalid") {
        return null;
      }
      port = parsedPort;
    } else {
      return null;
    }
  } else {
    const firstColon = hostPort.indexOf(":");
    const lastColon = hostPort.lastIndexOf(":");
    if (firstColon !== lastColon) {
      return null;
    }
    const rawHost = firstColon >= 0 ? hostPort.slice(0, firstColon) : hostPort;
    const validatedHost = normalizeDnsOrIpv4Host(rawHost);
    if (validatedHost === null) {
      return null;
    }
    normalizedHost = validatedHost;
    if (firstColon >= 0) {
      const parsedPort = parseOptionalPort(hostPort.slice(firstColon + 1));
      if (parsedPort === "invalid") {
        return null;
      }
      port = parsedPort;
    } else {
      port = null;
    }
  }

  const isDefaultPort =
    (scheme === "http" && port === "80") || (scheme === "https" && port === "443");
  const effectivePort = isDefaultPort ? null : port;
  const site = effectivePort !== null ? `${normalizedHost}:${effectivePort}` : normalizedHost;
  const origin = `${scheme}://${site}`;
  const normalizedPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const fullSanitized = `${origin}${normalizedPath}`;
  const url = truncateSafe(fullSanitized, MAX_SANITIZED_URL_LENGTH);

  return { site, url };
}
