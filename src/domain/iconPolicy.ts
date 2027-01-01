export const ALLOWED_RASTER_ICON_MIMES = [
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/webp",
] as const;

export type AllowedRasterIconMime = (typeof ALLOWED_RASTER_ICON_MIMES)[number];

export const MAX_ICON_PAYLOAD_BYTES = 65_536; // 64 KiB
export const DEFAULT_ICON_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_ICON_CACHE_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB
export const DEFAULT_ICON_POSITIVE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const DEFAULT_ICON_NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const RESERVED_OR_PRIVATE_TLDS: ReadonlySet<string> = new Set([
  "local",
  "internal",
  "lan",
  "corp",
  "home",
  "arpa",
  "localhost",
  "localdomain",
  "test",
  "example",
  "invalid",
  "intranet",
  "private",
  "workgroup",
  "onion",
  "alt",
]);

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PUBLIC_TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$/;
const DISALLOWED_HOST_CHARS_RE = /[\s/:?#@%\\[\]<>'"`]/;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code >= 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes and validates a public website hostname eligible for server-side
 * favicon resolution. Strictly rejects full URLs, paths, queries, fragments,
 * ports, credentials, IPv4/IPv6 literals, single-label hosts, localhost, and
 * reserved/private/local/internal/test TLDs.
 */
export function normalizePublicIconHost(rawHost: string): string | null {
  const trimmed = rawHost.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.length > 253 || hasControlChars(trimmed)) {
    return null;
  }
  if (DISALLOWED_HOST_CHARS_RE.test(trimmed)) {
    return null;
  }

  const host = trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
  if (host.length === 0 || host.length > 253 || host.startsWith(".") || host.includes("..")) {
    return null;
  }

  const labels = host.split(".");
  if (labels.length < 2) {
    return null;
  }

  for (const label of labels) {
    if (!DNS_LABEL_RE.test(label)) {
      return null;
    }
  }

  const tld = labels[labels.length - 1];
  if (tld === undefined || !PUBLIC_TLD_RE.test(tld) || RESERVED_OR_PRIVATE_TLDS.has(tld)) {
    return null;
  }

  // Reject reserved example second-level domains (RFC 2606)
  const sld = labels[labels.length - 2];
  if (
    labels.length >= 2 &&
    sld === "example" &&
    (tld === "com" || tld === "net" || tld === "org")
  ) {
    return null;
  }

  return host;
}

export function isEligiblePublicIconHost(rawHost: string): boolean {
  return normalizePublicIconHost(rawHost) !== null;
}

/**
 * Normalizes an application name into a safe filesystem/URL slug without path
 * separators or traversal characters. Returns null for empty or unusable inputs.
 */
export function normalizeAppIconKey(rawApp: string): string | null {
  const trimmed = rawApp.trim().toLowerCase();
  if (trimmed.length === 0 || hasControlChars(trimmed)) {
    return null;
  }
  // Strip common executable extensions (.app, .exe) before slugifying
  const withoutExt = trimmed.replace(/\.(?:app|exe)$/i, "");
  const slug = withoutExt
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
  return slug.length > 0 ? slug : null;
}

/**
 * Curated well-known application keys mapped to canonical public domains for
 * configurable online icon fallback when local OS extraction does not find an icon.
 * Unknown or internal app names are never guessed as `<app>.com`.
 */
export const CURATED_APP_ICON_DOMAINS: Readonly<Record<string, string>> = {
  "1password": "1password.com",
  alacritty: "alacritty.org",
  "android-studio": "developer.android.com",
  arc: "arc.net",
  bitwarden: "bitwarden.com",
  brave: "brave.com",
  "brave-browser": "brave.com",
  chatgpt: "chatgpt.com",
  chrome: "google.com",
  chromium: "chromium.org",
  claude: "claude.ai",
  code: "code.visualstudio.com",
  cursor: "cursor.com",
  datagrip: "jetbrains.com",
  discord: "discord.com",
  docker: "docker.com",
  "docker-desktop": "docker.com",
  edge: "microsoft.com",
  figma: "figma.com",
  firefox: "firefox.com",
  ghostty: "ghostty.org",
  "github-desktop": "github.com",
  goland: "jetbrains.com",
  "google-chrome": "google.com",
  insomnia: "insomnia.rest",
  "intellij-idea": "jetbrains.com",
  iterm2: "iterm2.com",
  kitty: "sw.kovidgoyal.net",
  linear: "linear.app",
  "microsoft-edge": "microsoft.com",
  "microsoft-outlook": "outlook.com",
  "microsoft-teams": "teams.microsoft.com",
  notion: "notion.so",
  obsidian: "obsidian.md",
  opera: "opera.com",
  orion: "kagi.com",
  postman: "postman.com",
  pycharm: "jetbrains.com",
  raycast: "raycast.com",
  safari: "apple.com",
  signal: "signal.org",
  sketch: "sketch.com",
  slack: "slack.com",
  spotify: "spotify.com",
  "sublime-text": "sublimetext.com",
  tableplus: "tableplus.com",
  teams: "teams.microsoft.com",
  telegram: "telegram.org",
  "visual-studio-code": "code.visualstudio.com",
  vivaldi: "vivaldi.com",
  "vs-code": "code.visualstudio.com",
  warp: "warp.dev",
  webstorm: "jetbrains.com",
  wezterm: "wezfurlong.org",
  whatsapp: "whatsapp.com",
  xcode: "developer.apple.com",
  zed: "zed.dev",
  zen: "zen-browser.app",
  "zen-browser": "zen-browser.app",
  zoom: "zoom.us",
  "zoom-us": "zoom.us",
};

export function lookupCuratedAppIconDomain(rawApp: string): string | null {
  const key = normalizeAppIconKey(rawApp);
  if (key === null || !Object.hasOwn(CURATED_APP_ICON_DOMAINS, key)) {
    return null;
  }
  return CURATED_APP_ICON_DOMAINS[key] ?? null;
}

function parseStrictIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  const [a, b, c, d] = nums;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }
  return [a, b, c, d];
}

function isPrivateIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseStrictIpv6Groups(raw: string): readonly number[] | null {
  const zoneIdx = raw.indexOf("%");
  const trimmed = (zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw).toLowerCase();
  if (trimmed.length === 0 || !trimmed.includes(":")) {
    return null;
  }

  let normalized = trimmed;
  // Handle embedded IPv4 suffix (e.g. ::ffff:127.0.0.1)
  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    const v4Part = normalized.slice(lastColon + 1);
    const v4 = parseStrictIpv4Octets(v4Part);
    if (v4 === null) {
      return null;
    }
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) {
    return null;
  }

  const parseSide = (side: string): number[] | null => {
    if (side.length === 0) return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) {
        return null;
      }
      out.push(Number.parseInt(tok, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseSide(halves[0] ?? "");
    return groups !== null && groups.length === 8 ? groups : null;
  }

  const left = parseSide(halves[0] ?? "");
  const right = parseSide(halves[1] ?? "");
  if (left === null || right === null) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

/**
 * Returns true if `rawIp` is a private, loopback, link-local, multicast,
 * documentation, reserved, or unparseable IPv4/IPv6 address (fail-closed SSRF guard).
 */
export function isPrivateIpAddress(rawIp: string): boolean {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "");
  if (trimmed.length === 0) {
    return true;
  }

  const v4 = parseStrictIpv4Octets(trimmed);
  if (v4 !== null) {
    return isPrivateIpv4Octets(v4);
  }

  const v6 = parseStrictIpv6Groups(trimmed);
  if (v6 === null) {
    return true; // Fail closed on unparseable IP literals
  }

  const g0 = v6[0] ?? 0;
  const g1 = v6[1] ?? 0;
  const g2 = v6[2] ?? 0;
  const g3 = v6[3] ?? 0;
  const g4 = v6[4] ?? 0;
  const g5 = v6[5] ?? 0;
  const g6 = v6[6] ?? 0;
  const g7 = v6[7] ?? 0;

  // :: (unspecified) and ::1 (loopback)
  const firstSevenZero =
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0;
  if (firstSevenZero && (g7 === 0 || g7 === 1)) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 -> enforce IPv4 private range checks
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return isPrivateIpv4Octets([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }

  // NAT64 64:ff9b::/96 -> enforce embedded IPv4 checks
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return isPrivateIpv4Octets([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }

  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard

  return false;
}

export function isAllowedRasterContentType(rawHeader: string | null | undefined): boolean {
  if (typeof rawHeader !== "string") {
    return false;
  }
  const mime = rawHeader.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    mime === "image/png" ||
    mime === "image/x-icon" ||
    mime === "image/vnd.microsoft.icon" ||
    mime === "image/webp"
  );
}

/**
 * Inspects leading binary magic bytes to verify an icon payload is a genuine
 * PNG, ICO, or WebP raster image. Strictly rejects SVG, XML, HTML, scripts,
 * empty buffers, and payloads exceeding MAX_ICON_PAYLOAD_BYTES.
 */
export function detectAllowedRasterIconMime(bytes: Uint8Array): AllowedRasterIconMime | null {
  if (bytes.byteLength < 6 || bytes.byteLength > MAX_ICON_PAYLOAD_BYTES) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // ICO: 00 00 01 00 + non-zero image count (little-endian uint16)
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00 &&
    ((bytes[4] ?? 0) > 0 || (bytes[5] ?? 0) > 0)
  ) {
    return "image/x-icon";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function formatIconCacheBytes(totalBytes: number): string {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return "0 B";
  }
  if (totalBytes < 1024) {
    return `${String(Math.round(totalBytes))} B`;
  }
  if (totalBytes < 1024 * 1024) {
    return `${(totalBytes / 1024).toFixed(1)} KiB`;
  }
  return `${(totalBytes / (1024 * 1024)).toFixed(2)} MiB`;
}
