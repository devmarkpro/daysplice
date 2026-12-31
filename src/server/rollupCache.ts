import type { DiscoveredDeviceV1 } from "../contracts/index.ts";
import type { DailyRollupFacts } from "../domain/index.ts";

export interface DailyRollupCacheOptions {
  readonly maxEntries: number;
  readonly ttlMs: number;
}

interface CachedDayEntry {
  readonly revision: number;
  readonly bucketFingerprint: string;
  readonly cachedAtMs: number;
  readonly facts: DailyRollupFacts;
}

export interface DailyRollupCache {
  get(params: {
    readonly deviceId: string;
    readonly reportingTimeZone: string;
    readonly localDate: string;
    readonly todayLocalDate: string;
    readonly revision: number;
    readonly bucketFingerprint: string;
    readonly nowMs: number;
  }): DailyRollupFacts | null;
  set(params: {
    readonly deviceId: string;
    readonly reportingTimeZone: string;
    readonly todayLocalDate: string;
    readonly revision: number;
    readonly bucketFingerprint: string;
    readonly nowMs: number;
    readonly facts: DailyRollupFacts;
  }): void;
  clear(): void;
  size(): number;
}

export function computeDeviceBucketFingerprint(device: DiscoveredDeviceV1): string {
  return JSON.stringify([
    device.windowBucketId,
    device.afkBucketId,
    device.webBucketIds,
    device.watchers.window,
    device.watchers.afk,
    device.watchers.web,
  ]);
}

function makeCacheKey(deviceId: string, reportingTimeZone: string, localDate: string): string {
  return `${deviceId}\0${reportingTimeZone}\0${localDate}`;
}

/**
 * Bounded process-local in-memory LRU cache of privacy-safe per-local-day rollup facts.
 * - Never persisted to disk or SQLite.
 * - Never stores raw window titles, full URLs, saved notes, entry labels, or rule patterns.
 * - Never caches today/future dates or incomplete/partial days.
 * - Automatically invalidates on edit/rule revision changes, watcher bucket changes, or TTL expiry.
 */
export function createDailyRollupCache(options: DailyRollupCacheOptions): DailyRollupCache {
  const maxEntries = Math.max(0, Math.floor(options.maxEntries));
  const ttlMs = Math.max(0, Math.floor(options.ttlMs));
  const store = new Map<string, CachedDayEntry>();

  return {
    get(params): DailyRollupFacts | null {
      if (maxEntries === 0 || ttlMs === 0) {
        return null;
      }
      if (params.localDate >= params.todayLocalDate) {
        return null;
      }
      const key = makeCacheKey(params.deviceId, params.reportingTimeZone, params.localDate);
      const entry = store.get(key);
      if (entry === undefined) {
        return null;
      }
      if (
        entry.revision !== params.revision ||
        entry.bucketFingerprint !== params.bucketFingerprint ||
        params.nowMs - entry.cachedAtMs >= ttlMs ||
        params.nowMs < entry.cachedAtMs
      ) {
        store.delete(key);
        return null;
      }
      // Refresh LRU recency
      store.delete(key);
      store.set(key, entry);
      return entry.facts;
    },

    set(params): void {
      if (maxEntries === 0 || ttlMs === 0) {
        return;
      }
      if (params.facts.localDate >= params.todayLocalDate) {
        return;
      }
      if (
        params.facts.incompleteRanges.length > 0 ||
        params.facts.webIncompleteRanges.length > 0
      ) {
        return;
      }
      const key = makeCacheKey(
        params.deviceId,
        params.reportingTimeZone,
        params.facts.localDate,
      );
      if (store.has(key)) {
        store.delete(key);
      }
      store.set(key, {
        revision: params.revision,
        bucketFingerprint: params.bucketFingerprint,
        cachedAtMs: params.nowMs,
        facts: params.facts,
      });
      while (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        store.delete(oldestKey);
      }
    },

    clear(): void {
      store.clear();
    },

    size(): number {
      return store.size;
    },
  };
}
