import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DiscoveredDeviceV1 } from "../../src/contracts/index.ts";
import type { DailyRollupFacts } from "../../src/domain/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  computeDeviceBucketFingerprint,
  createDailyRollupCache,
} from "../../src/server/rollupCache.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeDayFacts(
  localDate: string,
  overrides: Partial<DailyRollupFacts> = {},
): DailyRollupFacts {
  return {
    localDate,
    start: `${localDate}T00:00:00.000Z`,
    end: `${localDate}T23:59:59.000Z`,
    rangeDurationMs: 86_400_000,
    watcherState: "ok",
    incompleteRanges: [],
    webIncompleteRanges: [],
    observed: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells: [] },
    edited: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells: [] },
    ...overrides,
  };
}

const DEVICE_A: DiscoveredDeviceV1 = {
  deviceId: "work-mac",
  hostname: "work-mac",
  windowBucketId: "aw-watcher-window_work-mac",
  afkBucketId: "aw-watcher-afk_work-mac",
  webBucketIds: [],
  watchers: { window: "present", afk: "present", web: "missing" },
};

describe("DailyRollupCache and rollup config", () => {
  it("enforces LRU eviction with recency refresh, TTL expiry, clock skew, revision, and bucketFingerprint invalidation", () => {
    const cache = createDailyRollupCache({ maxEntries: 2, ttlMs: 60_000 });
    const fpA = computeDeviceBucketFingerprint(DEVICE_A);
    const fpWithWeb = computeDeviceBucketFingerprint({
      ...DEVICE_A,
      webBucketIds: ["aw-watcher-web-chrome_work-mac"],
      watchers: { ...DEVICE_A.watchers, web: "present" },
    });

    const d1 = makeDayFacts("2026-03-01");
    const d2 = makeDayFacts("2026-03-02");
    const d3 = makeDayFacts("2026-03-03");

    cache.set({
      deviceId: "work-mac",
      reportingTimeZone: "UTC",
      todayLocalDate: "2026-04-01",
      revision: 1,
      bucketFingerprint: fpA,
      nowMs: 100_000,
      facts: d1,
    });
    cache.set({
      deviceId: "work-mac",
      reportingTimeZone: "UTC",
      todayLocalDate: "2026-04-01",
      revision: 1,
      bucketFingerprint: fpA,
      nowMs: 100_000,
      facts: d2,
    });
    expect(cache.size()).toBe(2);

    // Touch d1 so d2 becomes the oldest LRU entry
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-01",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 105_000,
      }),
    ).toBe(d1);

    // Inserting d3 evicts d2 while keeping d1
    cache.set({
      deviceId: "work-mac",
      reportingTimeZone: "UTC",
      todayLocalDate: "2026-04-01",
      revision: 1,
      bucketFingerprint: fpA,
      nowMs: 106_000,
      facts: d3,
    });
    expect(cache.size()).toBe(2);
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-02",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 107_000,
      }),
    ).toBeNull();
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-01",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 107_000,
      }),
    ).toBe(d1);

    // Negative clock skew invalidates entry
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-01",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 99_000,
      }),
    ).toBeNull();

    // TTL expiry invalidates d3
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-03",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 106_000 + 60_000,
      }),
    ).toBeNull();

    // Re-insert d1 and verify watcher bucketFingerprint change invalidates it
    cache.set({
      deviceId: "work-mac",
      reportingTimeZone: "UTC",
      todayLocalDate: "2026-04-01",
      revision: 2,
      bucketFingerprint: fpA,
      nowMs: 200_000,
      facts: d1,
    });
    expect(
      cache.get({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        localDate: "2026-03-01",
        todayLocalDate: "2026-04-01",
        revision: 2,
        bucketFingerprint: fpWithWeb,
        nowMs: 201_000,
      }),
    ).toBeNull();
  });

  it("never caches today, future dates, partial days, web-incomplete days, or when disabled", () => {
    const cache = createDailyRollupCache({ maxEntries: 10, ttlMs: 60_000 });
    const fpA = computeDeviceBucketFingerprint(DEVICE_A);

    for (const facts of [
      makeDayFacts("2026-04-01"), // today
      makeDayFacts("2026-04-02"), // future
      makeDayFacts("2026-03-10", {
        incompleteRanges: [
          {
            watcher: "window",
            bucketId: "b",
            start: "2026-03-10T10:00:00.000Z",
            end: "2026-03-10T11:00:00.000Z",
            reason: "limit-saturated",
          },
        ],
      }),
      makeDayFacts("2026-03-11", {
        webIncompleteRanges: [
          {
            bucketId: "b-web",
            start: "2026-03-11T10:00:00.000Z",
            end: "2026-03-11T11:00:00.000Z",
            reason: "read-failed",
          },
        ],
      }),
    ]) {
      cache.set({
        deviceId: "work-mac",
        reportingTimeZone: "UTC",
        todayLocalDate: "2026-04-01",
        revision: 1,
        bucketFingerprint: fpA,
        nowMs: 100_000,
        facts,
      });
    }
    expect(cache.size()).toBe(0);

    const disabled = createDailyRollupCache({ maxEntries: 0, ttlMs: 60_000 });
    disabled.set({
      deviceId: "work-mac",
      reportingTimeZone: "UTC",
      todayLocalDate: "2026-04-01",
      revision: 1,
      bucketFingerprint: fpA,
      nowMs: 100_000,
      facts: makeDayFacts("2026-03-01"),
    });
    expect(disabled.size()).toBe(0);
  });

  it("parses and validates DAYSPLICE_ROLLUP_* environment variables in resolveServerConfig", () => {
    const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-rollup-cfg-"));
    tempDirs.push(isolatedDir);

    const cfg = resolveServerConfig(
      { dataDir: isolatedDir },
      {
        DAYSPLICE_TIMEZONE: "UTC",
        DAYSPLICE_ROLLUP_MAX_CHUNKS: "45",
        DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES: "0",
        DAYSPLICE_ROLLUP_CACHE_TTL_MS: "120000",
      },
    );
    expect(cfg.rollup).toEqual({
      maxChunksPerRequest: 45,
      cacheMaxEntries: 0,
      cacheTtlMs: 120_000,
    });

    expect(() =>
      resolveServerConfig(
        { dataDir: isolatedDir },
        { DAYSPLICE_TIMEZONE: "UTC", DAYSPLICE_ROLLUP_MAX_CHUNKS: "0" },
      ),
    ).toThrow(/DAYSPLICE_ROLLUP_MAX_CHUNKS/);
    expect(() =>
      resolveServerConfig(
        { dataDir: isolatedDir },
        { DAYSPLICE_TIMEZONE: "UTC", DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES: "99999" },
      ),
    ).toThrow(/DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES/);
  });
});
