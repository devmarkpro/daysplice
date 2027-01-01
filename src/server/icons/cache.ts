import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { z } from "zod";
import {
  ICON_LOOKUP_FAILURE_REASONS,
  iconLookupFailureReasonV1Schema,
  type IconFailedLookupCountV1,
  type IconLookupFailureReasonV1,
} from "../../contracts/index.ts";
import {
  ALLOWED_RASTER_ICON_MIMES,
  DEFAULT_ICON_CACHE_MAX_BYTES,
  DEFAULT_ICON_CACHE_MAX_ENTRIES,
  DEFAULT_ICON_NEGATIVE_TTL_MS,
  DEFAULT_ICON_POSITIVE_TTL_MS,
  DEFAULT_ICON_TRANSIENT_NEGATIVE_TTL_MS,
  detectAllowedRasterIconMime,
  isTransientIconLookupFailure,
  MAX_ICON_PAYLOAD_BYTES,
  type AllowedRasterIconMime,
} from "../../domain/index.ts";
import { readOwnerOnlyFileUtf8 } from "../config.ts";
import {
  commitOwnerOnlyConfigFile,
  ensureSafeParentDirectory,
  withConfigFileLockAsync,
} from "../configStore.ts";

export type IconCacheEntryKind = "site" | "app";
export type IconCacheEntryOrigin = "local-os" | "online";

const MAX_INDEX_FILE_BYTES = 1_048_576;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const iconCacheIndexEntrySchema = z.strictObject({
  kind: z.enum(["site", "app"]),
  key: z.string().min(1).max(253),
  negative: z.boolean(),
  sha256: z.string().regex(SHA256_HEX_RE).nullable(),
  mimeType: z.enum(ALLOWED_RASTER_ICON_MIMES).nullable(),
  sizeBytes: z.number().int().min(0).max(MAX_ICON_PAYLOAD_BYTES),
  origin: z.enum(["local-os", "online"]).nullable(),
  /** Absent on misses written before reasons existed; those count as expired so they are retried once. */
  failureReason: iconLookupFailureReasonV1Schema.optional(),
  fetchedAtMs: z.number().int().min(0),
  lastAccessedAtMs: z.number().int().min(0),
});

type IconCacheIndexEntry = z.infer<typeof iconCacheIndexEntrySchema>;

const iconCacheIndexSchema = z.strictObject({
  version: z.literal(1),
  cacheVersion: z.number().int().min(0),
  clearGeneration: z.number().int().min(0).default(0),
  lastRefreshedAt: z.iso.datetime().nullable(),
  entries: z.array(iconCacheIndexEntrySchema),
});

interface IconCacheIndexData {
  version: 1;
  cacheVersion: number;
  clearGeneration: number;
  lastRefreshedAt: string | null;
  entries: IconCacheIndexEntry[];
}

export type IconCacheLookupResult =
  | {
      readonly status: "hit";
      readonly bytes: Uint8Array;
      readonly mimeType: AllowedRasterIconMime;
      readonly origin: IconCacheEntryOrigin;
    }
  | { readonly status: "negative" }
  | { readonly status: "miss" };

export interface IconCacheStats {
  readonly cacheDir: string;
  readonly cacheVersion: number;
  readonly entryCount: number;
  readonly negativeEntryCount: number;
  readonly failedLookups: readonly IconFailedLookupCountV1[];
  readonly totalBytes: number;
  readonly maxEntries: number;
  readonly maxBytes: number;
  readonly lastRefreshedAt: string | null;
}

export interface IconDiskCache {
  readonly cacheDir: string;
  getClearGeneration(): number;
  get(kind: IconCacheEntryKind, key: string): Promise<IconCacheLookupResult>;
  putPositive(params: {
    readonly kind: IconCacheEntryKind;
    readonly key: string;
    readonly bytes: Uint8Array;
    readonly mimeType: AllowedRasterIconMime;
    readonly origin: IconCacheEntryOrigin;
    readonly expectedClearGeneration?: number;
  }): Promise<boolean>;
  putNegative(
    kind: IconCacheEntryKind,
    key: string,
    options: {
      readonly reason: IconLookupFailureReasonV1;
      readonly expectedClearGeneration?: number;
      readonly preserveExistingPositive?: boolean;
    },
  ): Promise<boolean>;
  deleteEntry(kind: IconCacheEntryKind, key: string): Promise<boolean>;
  listEntries(): readonly { readonly kind: IconCacheEntryKind; readonly key: string }[];
  markRefreshed(): Promise<IconCacheStats>;
  clear(): Promise<{ readonly removedCount: number; readonly stats: IconCacheStats }>;
  getStats(): IconCacheStats;
}

export interface IconDiskCacheOptions {
  readonly dataDir: string;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  readonly positiveTtlMs?: number;
  readonly negativeTtlMs?: number;
  readonly transientNegativeTtlMs?: number;
  readonly now?: () => Date;
  readonly platform?: NodeJS.Platform;
}

function createEmptyIndex(
  cacheVersion = 0,
  lastRefreshedAt: string | null = null,
  clearGeneration = 0,
): IconCacheIndexData {
  return {
    version: 1,
    cacheVersion,
    clearGeneration,
    lastRefreshedAt,
    entries: [],
  };
}

function readIndexSignature(indexPath: string): string {
  try {
    const stat = fs.lstatSync(indexPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return "unsafe";
    }
    return `${String(stat.mtimeMs)}:${String(stat.size)}:${String(stat.ino)}`;
  } catch {
    return "missing";
  }
}

export function createIconDiskCache(options: IconDiskCacheOptions): IconDiskCache {
  const cacheDir = path.join(options.dataDir, "icon-cache");
  const indexPath = path.join(cacheDir, "index.json");
  const maxEntries = options.maxEntries ?? DEFAULT_ICON_CACHE_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? DEFAULT_ICON_CACHE_MAX_BYTES;
  const positiveTtlMs = options.positiveTtlMs ?? DEFAULT_ICON_POSITIVE_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_ICON_NEGATIVE_TTL_MS;
  const transientNegativeTtlMs =
    options.transientNegativeTtlMs ?? DEFAULT_ICON_TRANSIENT_NEGATIVE_TTL_MS;
  const now = options.now ?? (() => new Date());
  const platform = options.platform ?? process.platform;

  function entryTtlMs(entry: IconCacheIndexEntry): number {
    if (!entry.negative) {
      return positiveTtlMs;
    }
    return entry.failureReason !== undefined && isTransientIconLookupFailure(entry.failureReason)
      ? transientNegativeTtlMs
      : negativeTtlMs;
  }

  function isEntryLive(entry: IconCacheIndexEntry, nowMs: number): boolean {
    // Misses written before reasons existed are retried once, even if the clock moved backwards since.
    if (entry.negative && entry.failureReason === undefined) {
      return false;
    }
    return nowMs - entry.fetchedAtMs < entryTtlMs(entry);
  }

  let cachedIndex: IconCacheIndexData = createEmptyIndex();
  let lastSignature: string | null = null;
  const recentAccessMs = new Map<string, number>();

  function mergeRecentAccess(index: IconCacheIndexData): void {
    for (const entry of index.entries) {
      const recorded = recentAccessMs.get(`${entry.kind}:${entry.key}`);
      if (recorded !== undefined && recorded > entry.lastAccessedAtMs) {
        entry.lastAccessedAtMs = recorded;
      }
    }
  }

  function loadIndexFromDisk(): IconCacheIndexData {
    ensureSafeParentDirectory(indexPath, "Icon cache index", { create: false, platform });
    const raw = readOwnerOnlyFileUtf8(indexPath, "Icon cache index", MAX_INDEX_FILE_BYTES, false);
    if (raw === null) {
      return createEmptyIndex();
    }
    try {
      const parsed = iconCacheIndexSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        return createEmptyIndex();
      }
      return {
        version: 1,
        cacheVersion: parsed.data.cacheVersion,
        clearGeneration: parsed.data.clearGeneration,
        lastRefreshedAt: parsed.data.lastRefreshedAt,
        entries: [...parsed.data.entries],
      };
    } catch {
      return createEmptyIndex();
    }
  }

  function reconcileRecentAccess(index: IconCacheIndexData): void {
    const liveKeys = new Set<string>(index.entries.map((entry) => `${entry.kind}:${entry.key}`));
    for (const key of recentAccessMs.keys()) {
      if (!liveKeys.has(key)) {
        recentAccessMs.delete(key);
      }
    }
  }

  function syncIfChanged(): IconCacheIndexData {
    const sig = readIndexSignature(indexPath);
    if (sig === lastSignature) {
      return cachedIndex;
    }
    if (sig === "unsafe") {
      return cachedIndex;
    }
    if (sig === "missing") {
      cachedIndex = createEmptyIndex();
      lastSignature = sig;
      recentAccessMs.clear();
      return cachedIndex;
    }
    try {
      cachedIndex = loadIndexFromDisk();
      lastSignature = sig;
      reconcileRecentAccess(cachedIndex);
    } catch {
      // Keep last valid in-memory index
    }
    return cachedIndex;
  }

  function blobPathForSha(sha256: string): string {
    if (!SHA256_HEX_RE.test(sha256)) {
      throw new Error("Invalid icon blob digest.");
    }
    return path.join(cacheDir, `${sha256}.bin`);
  }

  function unlinkBlobIfUnreferenced(sha256: string | null, remaining: readonly IconCacheIndexEntry[]): void {
    if (sha256 === null) {
      return;
    }
    if (remaining.some((item) => !item.negative && item.sha256 === sha256)) {
      return;
    }
    try {
      const target = blobPathForSha(sha256);
      const stat = fs.lstatSync(target);
      if (stat.isFile() && !stat.isSymbolicLink()) {
        fs.unlinkSync(target);
      }
    } catch {
      // Ignore already-deleted blob
    }
  }

  function writeBlobAtomically(sha256: string, bytes: Uint8Array): void {
    const targetPath = blobPathForSha(sha256);
    ensureSafeParentDirectory(targetPath, "Icon cache blob", { create: true, platform });
    try {
      const existing = fs.lstatSync(targetPath);
      if (existing.isSymbolicLink()) {
        throw new Error(`Icon cache blob "${targetPath}" must not be a symbolic link.`);
      }
      if (existing.isFile() && existing.size === bytes.byteLength) {
        return; // Content-addressed blob already present
      }
    } catch (error: unknown) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { readonly code: unknown }).code)
          : "";
      if (code !== "ENOENT") {
        throw error;
      }
    }

    const tempPath = `${targetPath}.tmp.${randomBytes(6).toString("hex")}`;
    const openFlags =
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      fs.constants.O_WRONLY |
      (fs.constants.O_NOFOLLOW ?? 0);
    const fd = fs.openSync(tempPath, openFlags, 0o600);
    let writtenOk = false;
    try {
      if (platform !== "win32") {
        fs.fchmodSync(fd, 0o600);
      }
      let offset = 0;
      while (offset < bytes.byteLength) {
        const n = fs.writeSync(fd, bytes, offset, bytes.byteLength - offset);
        if (n <= 0) {
          throw new Error("Short write while writing icon blob.");
        }
        offset += n;
      }
      fs.fsyncSync(fd);
      writtenOk = true;
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore secondary close error
      }
      if (!writtenOk) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Ignore temp cleanup failure
        }
      }
    }

    try {
      fs.renameSync(tempPath, targetPath);
    } catch (error: unknown) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // Ignore temp cleanup failure
      }
      throw error;
    }
  }

  function readBlobBytes(sha256: string): Uint8Array | null {
    const targetPath = blobPathForSha(sha256);
    const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    let fd: number;
    try {
      fd = fs.openSync(targetPath, openFlags);
    } catch {
      return null;
    }
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_ICON_PAYLOAD_BYTES) {
        return null;
      }
      if (platform !== "win32" && (stat.mode & 0o077) !== 0) {
        return null;
      }
      const buf = Buffer.allocUnsafe(stat.size);
      let offset = 0;
      while (offset < stat.size) {
        const read = fs.readSync(fd, buf, offset, stat.size - offset, null);
        if (read === 0) {
          break;
        }
        offset += read;
      }
      if (offset !== stat.size) {
        return null;
      }
      const bytes = new Uint8Array(buf);
      return detectAllowedRasterIconMime(bytes) !== null ? bytes : null;
    } finally {
      fs.closeSync(fd);
    }
  }

  function pruneAndEvict(index: IconCacheIndexData, nowMs: number): readonly (string | null)[] {
    const removedShas: (string | null)[] = [];
    const live: IconCacheIndexEntry[] = [];

    for (const entry of index.entries) {
      if (isEntryLive(entry, nowMs)) {
        live.push(entry);
      } else {
        removedShas.push(entry.sha256);
      }
    }

    const negatives = live.filter((e) => e.negative);
    // Keep negative cache bounded too (at most maxEntries)
    negatives.sort((a, b) => b.lastAccessedAtMs - a.lastAccessedAtMs);
    const keptNegatives = negatives.slice(0, maxEntries);

    const positives = live.filter((e) => !e.negative);
    // Strict LRU: sort newest-to-oldest and evict strictly from the least-recently-used tail
    positives.sort((a, b) => b.lastAccessedAtMs - a.lastAccessedAtMs);

    let runningBytes = positives.reduce((sum, entry) => sum + entry.sizeBytes, 0);
    while (
      positives.length > 0 &&
      (positives.length > maxEntries || runningBytes > maxBytes)
    ) {
      const evicted = positives.pop();
      if (evicted !== undefined) {
        runningBytes -= evicted.sizeBytes;
        removedShas.push(evicted.sha256);
      }
    }

    index.entries = [...positives, ...keptNegatives];
    reconcileRecentAccess(index);
    return removedShas;
  }

  function persistIndexLocked(index: IconCacheIndexData): void {
    iconCacheIndexSchema.parse(index);
    commitOwnerOnlyConfigFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, { platform });
    cachedIndex = {
      ...index,
      entries: [...index.entries],
    };
    lastSignature = null;
  }

  function computeStats(index: IconCacheIndexData): IconCacheStats {
    const nowMs = now().getTime();
    let entryCount = 0;
    let negativeEntryCount = 0;
    let totalBytes = 0;
    const failureCounts = new Map<IconLookupFailureReasonV1, number>();
    for (const entry of index.entries) {
      if (!isEntryLive(entry, nowMs)) {
        continue;
      }
      if (entry.negative) {
        negativeEntryCount += 1;
        if (entry.failureReason !== undefined) {
          failureCounts.set(entry.failureReason, (failureCounts.get(entry.failureReason) ?? 0) + 1);
        }
      } else {
        entryCount += 1;
        totalBytes += entry.sizeBytes;
      }
    }
    return {
      cacheDir,
      cacheVersion: index.cacheVersion,
      entryCount,
      negativeEntryCount,
      failedLookups: ICON_LOOKUP_FAILURE_REASONS.flatMap((reason) => {
        const count = failureCounts.get(reason) ?? 0;
        return count > 0 ? [{ reason, count }] : [];
      }),
      totalBytes,
      maxEntries,
      maxBytes,
      lastRefreshedAt: index.lastRefreshedAt,
    };
  }

  // Hydrate initial index if present
  syncIfChanged();

  return {
    cacheDir,

    getClearGeneration(): number {
      return syncIfChanged().clearGeneration;
    },

    async get(kind: IconCacheEntryKind, key: string): Promise<IconCacheLookupResult> {
      const index = syncIfChanged();
      const nowMs = now().getTime();
      const match = index.entries.find((item) => item.kind === kind && item.key === key);
      if (match === undefined) {
        return { status: "miss" };
      }
      if (!isEntryLive(match, nowMs)) {
        return { status: "miss" };
      }
      if (match.negative) {
        return { status: "negative" };
      }
      if (match.sha256 === null || match.mimeType === null || match.origin === null) {
        return { status: "miss" };
      }
      const bytes = readBlobBytes(match.sha256);
      if (bytes === null) {
        return { status: "miss" };
      }
      // Update in-memory LRU timestamp cleanly without writing on every read
      match.lastAccessedAtMs = nowMs;
      recentAccessMs.set(`${kind}:${key}`, nowMs);
      return {
        status: "hit",
        bytes,
        mimeType: match.mimeType,
        origin: match.origin,
      };
    },

    async putPositive(params): Promise<boolean> {
      const verifiedMime = detectAllowedRasterIconMime(params.bytes);
      if (verifiedMime === null) {
        throw new Error("Refused to cache non-raster or oversized icon payload.");
      }
      const sha256 = createHash("sha256").update(params.bytes).digest("hex");
      const nowMs = now().getTime();

      return withConfigFileLockAsync(
        indexPath,
        () => {
          const index = loadIndexFromDisk();
          if (
            params.expectedClearGeneration !== undefined &&
            index.clearGeneration !== params.expectedClearGeneration
          ) {
            return false;
          }
          mergeRecentAccess(index);
          writeBlobAtomically(sha256, params.bytes);

          const prev = index.entries.find(
            (item) => item.kind === params.kind && item.key === params.key,
          );
          const filtered = index.entries.filter(
            (item) => !(item.kind === params.kind && item.key === params.key),
          );
          filtered.push({
            kind: params.kind,
            key: params.key,
            negative: false,
            sha256,
            mimeType: verifiedMime,
            sizeBytes: params.bytes.byteLength,
            origin: params.origin,
            fetchedAtMs: nowMs,
            lastAccessedAtMs: nowMs,
          });
          recentAccessMs.set(`${params.kind}:${params.key}`, nowMs);
          index.entries = filtered;
          const evictedShas = pruneAndEvict(index, nowMs);
          persistIndexLocked(index);
          if (prev !== undefined && prev.sha256 !== sha256) {
            unlinkBlobIfUnreferenced(prev.sha256, index.entries);
          }
          for (const evicted of evictedShas) {
            unlinkBlobIfUnreferenced(evicted, index.entries);
          }
          return true;
        },
        { platform },
      );
    },

    async putNegative(kind: IconCacheEntryKind, key: string, putOptions): Promise<boolean> {
      const nowMs = now().getTime();
      return withConfigFileLockAsync(
        indexPath,
        () => {
          const index = loadIndexFromDisk();
          if (
            putOptions.expectedClearGeneration !== undefined &&
            index.clearGeneration !== putOptions.expectedClearGeneration
          ) {
            return false;
          }
          const prev = index.entries.find((item) => item.kind === kind && item.key === key);
          if (
            putOptions.preserveExistingPositive === true &&
            prev !== undefined &&
            !prev.negative &&
            nowMs - prev.fetchedAtMs < positiveTtlMs
          ) {
            return false;
          }
          mergeRecentAccess(index);
          const filtered = index.entries.filter((item) => !(item.kind === kind && item.key === key));
          filtered.push({
            kind,
            key,
            negative: true,
            sha256: null,
            mimeType: null,
            sizeBytes: 0,
            origin: null,
            failureReason: putOptions.reason,
            fetchedAtMs: nowMs,
            lastAccessedAtMs: nowMs,
          });
          recentAccessMs.set(`${kind}:${key}`, nowMs);
          index.entries = filtered;
          const evictedShas = pruneAndEvict(index, nowMs);
          persistIndexLocked(index);
          if (prev !== undefined) {
            unlinkBlobIfUnreferenced(prev.sha256, index.entries);
          }
          for (const evicted of evictedShas) {
            unlinkBlobIfUnreferenced(evicted, index.entries);
          }
          return true;
        },
        { platform },
      );
    },

    async deleteEntry(kind: IconCacheEntryKind, key: string): Promise<boolean> {
      let removed = false;
      recentAccessMs.delete(`${kind}:${key}`);
      await withConfigFileLockAsync(
        indexPath,
        () => {
          const index = loadIndexFromDisk();
          const match = index.entries.find((item) => item.kind === kind && item.key === key);
          if (match === undefined) {
            return;
          }
          removed = true;
          index.entries = index.entries.filter((item) => !(item.kind === kind && item.key === key));
          persistIndexLocked(index);
          unlinkBlobIfUnreferenced(match.sha256, index.entries);
        },
        { platform },
      );
      return removed;
    },

    listEntries(): readonly { readonly kind: IconCacheEntryKind; readonly key: string }[] {
      const index = syncIfChanged();
      return index.entries.map((entry) => ({ kind: entry.kind, key: entry.key }));
    },

    async markRefreshed(): Promise<IconCacheStats> {
      const nowIso = now().toISOString();
      return withConfigFileLockAsync(
        indexPath,
        () => {
          const index = loadIndexFromDisk();
          index.cacheVersion += 1;
          index.lastRefreshedAt = nowIso;
          persistIndexLocked(index);
          return computeStats(index);
        },
        { platform },
      );
    },

    async clear(): Promise<{ readonly removedCount: number; readonly stats: IconCacheStats }> {
      recentAccessMs.clear();
      return withConfigFileLockAsync(
        indexPath,
        () => {
          const index = loadIndexFromDisk();
          const removedCount = index.entries.filter((e) => !e.negative).length;
          const oldShas = index.entries.map((e) => e.sha256);
          const nextIndex = createEmptyIndex(
            index.cacheVersion + 1,
            index.lastRefreshedAt,
            index.clearGeneration + 1,
          );
          persistIndexLocked(nextIndex);
          for (const sha of oldShas) {
            unlinkBlobIfUnreferenced(sha, []);
          }
          // Also remove any orphaned *.bin files inside icon-cache/
          try {
            for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
              if (entry.isFile() && entry.name.endsWith(".bin")) {
                fs.unlinkSync(path.join(cacheDir, entry.name));
              }
            }
          } catch {
            // Ignore cleanup errors
          }
          return {
            removedCount,
            stats: computeStats(nextIndex),
          };
        },
        { platform },
      );
    },

    getStats(): IconCacheStats {
      return computeStats(syncIfChanged());
    },
  };
}
