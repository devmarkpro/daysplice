import {
  CONTRACT_VERSION,
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
  type IconCacheClearResponseV1,
  type IconCacheRefreshRequestV1,
  type IconCacheRefreshResponseV1,
  type IconCacheStatusResponseV1,
} from "../../contracts/index.ts";
import {
  lookupCuratedAppIconDomain,
  normalizeAppIconKey,
  normalizePublicIconHost,
  type AllowedRasterIconMime,
} from "../../domain/index.ts";
import type { RuntimeSettingsStore } from "../settingsStore.ts";
import { createIconDiskCache, type IconDiskCache } from "./cache.ts";
import { createOnlineIconFetcher, type OnlineIconFetcher } from "./fetcher.ts";
import { createLocalAppIconExtractor, type LocalAppIconExtractor } from "./localApps.ts";

export type ResolvedIconResult =
  | {
      readonly status: "hit";
      readonly bytes: Uint8Array;
      readonly mimeType: AllowedRasterIconMime;
    }
  | { readonly status: "disabled" | "ineligible" | "miss" };

export interface IconService {
  resolveSiteIcon(rawDomain: string, options?: { readonly bypassCache?: boolean }): Promise<ResolvedIconResult>;
  resolveAppIcon(rawApp: string, options?: { readonly bypassCache?: boolean }): Promise<ResolvedIconResult>;
  getStatus(): IconCacheStatusResponseV1;
  refresh(request: IconCacheRefreshRequestV1): Promise<IconCacheRefreshResponseV1>;
  clear(): Promise<IconCacheClearResponseV1>;
}

export interface CreateIconServiceOptions {
  readonly dataDir: string;
  readonly settingsStore: RuntimeSettingsStore;
  readonly cache?: IconDiskCache;
  readonly fetcher?: OnlineIconFetcher;
  readonly localAppExtractor?: LocalAppIconExtractor;
  readonly now?: () => Date;
  readonly platform?: NodeJS.Platform;
}

const MAX_REFRESH_CONCURRENCY = 4;

export function createIconService(options: CreateIconServiceOptions): IconService {
  const cache =
    options.cache ??
    createIconDiskCache({
      dataDir: options.dataDir,
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(options.platform !== undefined ? { platform: options.platform } : {}),
    });
  const fetcher = options.fetcher ?? createOnlineIconFetcher();
  const localAppExtractor =
    options.localAppExtractor ??
    createLocalAppIconExtractor(
      options.platform !== undefined ? { platform: options.platform } : undefined,
    );

  const inFlight = new Map<string, Promise<ResolvedIconResult>>();
  let clearGeneration = 0;

  function isOnlineFetchAllowedNow(): boolean {
    const latest = options.settingsStore.getSettings().icons;
    return latest.enabled && latest.fetchOnline;
  }

  function deduplicate(
    dedupeKey: string,
    work: (opGeneration: number, persistedClearGen: number) => Promise<ResolvedIconResult>,
  ): Promise<ResolvedIconResult> {
    const existing = inFlight.get(dedupeKey);
    if (existing !== undefined) {
      return existing;
    }
    const opGeneration = clearGeneration;
    const persistedClearGen = cache.getClearGeneration();
    const promise = work(opGeneration, persistedClearGen).finally(() => {
      if (inFlight.get(dedupeKey) === promise) {
        inFlight.delete(dedupeKey);
      }
    });
    inFlight.set(dedupeKey, promise);
    return promise;
  }

  function buildStatusResponse(
    statsOverride?: ReturnType<IconDiskCache["getStats"]>,
  ): IconCacheStatusResponseV1 {
    const iconSettings = options.settingsStore.getSettings().icons;
    const stats = statsOverride ?? cache.getStats();
    return parseIconCacheStatusResponseV1({
      contractVersion: CONTRACT_VERSION,
      enabled: iconSettings.enabled,
      fetchOnline: iconSettings.fetchOnline,
      source: iconSettings.source,
      cacheVersion: stats.cacheVersion,
      cacheDir: stats.cacheDir,
      entryCount: stats.entryCount,
      negativeEntryCount: stats.negativeEntryCount,
      failedLookups: stats.failedLookups,
      totalBytes: stats.totalBytes,
      maxEntries: stats.maxEntries,
      maxBytes: stats.maxBytes,
      lastRefreshedAt: stats.lastRefreshedAt,
    });
  }

  async function resolveSiteIconInternal(
    rawDomain: string,
    bypassCache: boolean,
  ): Promise<ResolvedIconResult> {
    const initialSettings = options.settingsStore.getSettings().icons;
    if (!initialSettings.enabled) {
      return { status: "disabled" };
    }

    const domain = normalizePublicIconHost(rawDomain);
    if (domain === null) {
      return { status: "ineligible" };
    }

    return deduplicate(
      `site:${domain}:${bypassCache ? "bypass" : "cached"}`,
      async (opGen, persistedClearGen) => {
        const existingCached = await cache.get("site", domain);
        if (!bypassCache) {
          if (existingCached.status === "hit") {
            return { status: "hit", bytes: existingCached.bytes, mimeType: existingCached.mimeType };
          }
          if (existingCached.status === "negative") {
            return { status: "miss" };
          }
        }

        // Re-read current privacy settings right before any outbound lookup
        const currentSettings = options.settingsStore.getSettings().icons;
        if (!currentSettings.enabled) {
          return { status: "disabled" };
        }
        if (!currentSettings.fetchOnline) {
          return { status: "miss" };
        }

        const outcome = await fetcher.fetchSiteIcon(domain, currentSettings.source, {
          shouldContinue: isOnlineFetchAllowedNow,
        });
        if (outcome.status === "fetched") {
          if (opGen === clearGeneration) {
            await cache.putPositive({
              kind: "site",
              key: domain,
              bytes: outcome.bytes,
              mimeType: outcome.mimeType,
              origin: "online",
              expectedClearGeneration: persistedClearGen,
            });
          }
          return { status: "hit", bytes: outcome.bytes, mimeType: outcome.mimeType };
        }

        // Under the disk lock, preserve any valid positive entry (from an earlier cache hit or concurrent refresh)
        // and abort if a local or cross-process clear incremented clearGeneration. A cancelled lookup is not a
        // failure, so turning online fetching back on retries it straight away.
        if (outcome.status === "failed" && opGen === clearGeneration) {
          await cache.putNegative("site", domain, {
            reason: outcome.reason,
            expectedClearGeneration: persistedClearGen,
            preserveExistingPositive: true,
          });
        }
        return { status: "miss" };
      },
    );
  }

  async function resolveAppIconInternal(
    rawApp: string,
    bypassCache: boolean,
  ): Promise<ResolvedIconResult> {
    const initialSettings = options.settingsStore.getSettings().icons;
    if (!initialSettings.enabled) {
      return { status: "disabled" };
    }

    const appKey = normalizeAppIconKey(rawApp);
    if (appKey === null) {
      return { status: "ineligible" };
    }

    return deduplicate(
      `app:${appKey}:${bypassCache ? "bypass" : "cached"}`,
      async (opGen, persistedClearGen) => {
        const existingCached = await cache.get("app", appKey);
        if (!bypassCache) {
          if (existingCached.status === "hit") {
            return { status: "hit", bytes: existingCached.bytes, mimeType: existingCached.mimeType };
          }
          if (existingCached.status === "negative") {
            return { status: "miss" };
          }
        }

        // 1. Zero-network local OS app bundle icon extraction
        const localIcon = await localAppExtractor(appKey);
        if (localIcon !== null) {
          if (opGen === clearGeneration) {
            await cache.putPositive({
              kind: "app",
              key: appKey,
              bytes: localIcon.bytes,
              mimeType: localIcon.mimeType,
              origin: "local-os",
              expectedClearGeneration: persistedClearGen,
            });
          }
          return { status: "hit", bytes: localIcon.bytes, mimeType: localIcon.mimeType };
        }

        // 2. Re-read current privacy settings right before configurable curated online lookup
        const currentSettings = options.settingsStore.getSettings().icons;
        if (!currentSettings.enabled) {
          return { status: "disabled" };
        }
        if (!currentSettings.fetchOnline) {
          return { status: "miss" };
        }

        const curatedDomain = lookupCuratedAppIconDomain(appKey);
        if (curatedDomain === null) {
          if (opGen === clearGeneration) {
            await cache.putNegative("app", appKey, {
              reason: "not-found",
              expectedClearGeneration: persistedClearGen,
              preserveExistingPositive: true,
            });
          }
          return { status: "miss" };
        }

        const outcome = await fetcher.fetchSiteIcon(curatedDomain, currentSettings.source, {
          shouldContinue: isOnlineFetchAllowedNow,
        });
        if (outcome.status === "fetched") {
          if (opGen === clearGeneration) {
            await cache.putPositive({
              kind: "app",
              key: appKey,
              bytes: outcome.bytes,
              mimeType: outcome.mimeType,
              origin: "online",
              expectedClearGeneration: persistedClearGen,
            });
          }
          return { status: "hit", bytes: outcome.bytes, mimeType: outcome.mimeType };
        }

        if (outcome.status === "failed" && opGen === clearGeneration) {
          await cache.putNegative("app", appKey, {
            reason: outcome.reason,
            expectedClearGeneration: persistedClearGen,
            preserveExistingPositive: true,
          });
        }
        return { status: "miss" };
      },
    );
  }

  return {
    resolveSiteIcon(rawDomain, opts): Promise<ResolvedIconResult> {
      return resolveSiteIconInternal(rawDomain, opts?.bypassCache === true);
    },

    resolveAppIcon(rawApp, opts): Promise<ResolvedIconResult> {
      return resolveAppIconInternal(rawApp, opts?.bypassCache === true);
    },

    getStatus(): IconCacheStatusResponseV1 {
      return buildStatusResponse();
    },

    async refresh(request: IconCacheRefreshRequestV1): Promise<IconCacheRefreshResponseV1> {
      const iconSettings = options.settingsStore.getSettings().icons;
      let refreshedCount = 0;
      let failedCount = 0;
      let skippedCount = 0;

      const targets: { readonly kind: "site" | "app"; readonly key: string }[] = [];
      if (request.scope === "site" && request.domain !== undefined) {
        const domain = normalizePublicIconHost(request.domain);
        if (domain === null) {
          skippedCount += 1;
        } else {
          targets.push({ kind: "site", key: domain });
        }
      } else if (request.scope === "app" && request.app !== undefined) {
        const appKey = normalizeAppIconKey(request.app);
        if (appKey === null) {
          skippedCount += 1;
        } else {
          targets.push({ kind: "app", key: appKey });
        }
      } else {
        targets.push(...cache.listEntries());
      }

      if (!iconSettings.enabled) {
        skippedCount += targets.length;
      } else {
        let cursor = 0;
        const runWorker = async (): Promise<void> => {
          while (cursor < targets.length) {
            const target = targets[cursor];
            cursor += 1;
            if (target === undefined) {
              continue;
            }
            const liveSettings = options.settingsStore.getSettings().icons;
            if (!liveSettings.enabled || (target.kind === "site" && !liveSettings.fetchOnline)) {
              skippedCount += 1;
              continue;
            }
            const result =
              target.kind === "site"
                ? await resolveSiteIconInternal(target.key, true)
                : await resolveAppIconInternal(target.key, true);
            if (result.status === "hit") {
              refreshedCount += 1;
            } else if (
              result.status === "ineligible" ||
              result.status === "disabled" ||
              (target.kind === "app" && !options.settingsStore.getSettings().icons.fetchOnline)
            ) {
              skippedCount += 1;
            } else {
              failedCount += 1;
            }
          }
        };

        const workerCount = Math.min(MAX_REFRESH_CONCURRENCY, Math.max(1, targets.length));
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      }

      const updatedStats = await cache.markRefreshed();
      return parseIconCacheRefreshResponseV1({
        contractVersion: CONTRACT_VERSION,
        scope: request.scope,
        refreshedCount,
        failedCount,
        skippedCount,
        status: buildStatusResponse(updatedStats),
      });
    },

    async clear(): Promise<IconCacheClearResponseV1> {
      clearGeneration += 1;
      inFlight.clear();
      const { removedCount, stats } = await cache.clear();
      return parseIconCacheClearResponseV1({
        contractVersion: CONTRACT_VERSION,
        removedCount,
        status: buildStatusResponse(stats),
      });
    },
  };
}
