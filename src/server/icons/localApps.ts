import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import {
  detectAllowedRasterIconMime,
  MAX_ICON_PAYLOAD_BYTES,
  normalizeAppIconKey,
  type AllowedRasterIconMime,
} from "../../domain/index.ts";

const execFileAsync = promisify(execFile);

export interface ExtractedLocalAppIcon {
  readonly bytes: Uint8Array;
  readonly mimeType: AllowedRasterIconMime;
}

export type LocalAppIconExtractor = (appKey: string) => Promise<ExtractedLocalAppIcon | null>;

/**
 * Folders whose direct entries are searched for `.app` bundles. System helpers such as Finder and
 * Dock live in CoreServices. Each folder is listed once and never scanned recursively.
 */
export function defaultMacOsAppSearchDirs(homedir: string): readonly string[] {
  return [
    "/Applications",
    "/System/Applications",
    "/System/Applications/Utilities",
    "/System/Library/CoreServices",
    "/System/Library/CoreServices/Applications",
    path.join(homedir, "Applications"),
  ];
}

const MACOS_BUNDLE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  code: ["visual-studio-code"],
  "vs-code": ["visual-studio-code"],
  chrome: ["google-chrome"],
  brave: ["brave-browser"],
  teams: ["microsoft-teams"],
  iterm2: ["iterm"],
  "zoom-us": ["zoom-us", "zoom"],
  // System helpers whose bundle names drop the space that their display names have.
  "control-center": ["controlcenter"],
  "notification-center": ["notificationcenter"],
};

export function findMacOsAppBundle(appKey: string, searchDirs: readonly string[]): string | null {
  const aliases = Object.hasOwn(MACOS_BUNDLE_ALIASES, appKey)
    ? (MACOS_BUNDLE_ALIASES[appKey] ?? [])
    : [];
  const candidates = new Set<string>([appKey, ...aliases]);

  for (const dir of searchDirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.name.toLowerCase().endsWith(".app")) {
        continue;
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      const slug = normalizeAppIconKey(entry.name);
      if (slug !== null && candidates.has(slug)) {
        return path.join(dir, entry.name);
      }
    }
  }
  return null;
}

async function resolveIcnsPathFromBundle(bundlePath: string): Promise<string | null> {
  const resourcesDir = path.join(bundlePath, "Contents", "Resources");
  const infoPlistPath = path.join(bundlePath, "Contents", "Info.plist");

  let iconFileName: string | null = null;
  if (fs.existsSync(infoPlistPath)) {
    try {
      const { stdout } = await execFileAsync(
        "/usr/bin/plutil",
        ["-convert", "json", "-o", "-", infoPlistPath],
        { timeout: 2_000, maxBuffer: 256 * 1024 },
      );
      const parsed: unknown = JSON.parse(stdout);
      if (typeof parsed === "object" && parsed !== null) {
        const record = parsed as Record<string, unknown>;
        const rawIcon =
          typeof record["CFBundleIconFile"] === "string"
            ? record["CFBundleIconFile"]
            : typeof record["CFBundleIconName"] === "string"
              ? record["CFBundleIconName"]
              : null;
        if (rawIcon !== null && rawIcon.trim().length > 0 && !rawIcon.includes("/") && !rawIcon.includes("..")) {
          iconFileName = rawIcon.trim().endsWith(".icns")
            ? rawIcon.trim()
            : `${rawIcon.trim()}.icns`;
        }
      }
    } catch {
      // Fall back to AppIcon.icns below
    }
  }

  const candidateNames = [
    ...(iconFileName !== null ? [iconFileName] : []),
    "AppIcon.icns",
    "app.icns",
  ];
  for (const name of candidateNames) {
    const full = path.join(resourcesDir, name);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile()) {
        return full;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Zero-network local OS app icon extractor. On macOS, extracts a 128x128 PNG
 * (falling back to 64x64 when needed to stay within 64 KiB) from an installed
 * `.app` bundle via native `/usr/bin/sips` (never using a shell).
 * Degrades cleanly to `null` on Linux/Windows or when no matching bundle exists.
 */
export function createLocalAppIconExtractor(options?: {
  readonly platform?: NodeJS.Platform;
  readonly searchDirs?: readonly string[];
}): LocalAppIconExtractor {
  const platform = options?.platform ?? process.platform;
  const searchDirs = options?.searchDirs ?? defaultMacOsAppSearchDirs(os.homedir());

  if (platform !== "darwin") {
    return async () => null;
  }

  return async (rawAppKey: string): Promise<ExtractedLocalAppIcon | null> => {
    const appKey = normalizeAppIconKey(rawAppKey);
    if (appKey === null) {
      return null;
    }

    const bundlePath = findMacOsAppBundle(appKey, searchDirs);
    if (bundlePath === null) {
      return null;
    }

    const icnsPath = await resolveIcnsPathFromBundle(bundlePath);
    if (icnsPath === null) {
      return null;
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-appicon-"));
    try {
      fs.chmodSync(tempDir, 0o700);
      const outPng = path.join(tempDir, "icon.png");
      // Prefer 128px (crisp 2x Retina in 40px session tiles), falling back to 64px if > 64 KiB
      for (const maxDim of ["128", "64"] as const) {
        await execFileAsync(
          "/usr/bin/sips",
          ["-s", "format", "png", "-Z", maxDim, icnsPath, "--out", outPng],
          { timeout: 3_000, maxBuffer: 64 * 1024 },
        );
        const stat = fs.lstatSync(outPng);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_ICON_PAYLOAD_BYTES) {
          continue;
        }
        const bytes = new Uint8Array(fs.readFileSync(outPng));
        const mimeType = detectAllowedRasterIconMime(bytes);
        if (mimeType !== null) {
          return { bytes, mimeType };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  };
}
