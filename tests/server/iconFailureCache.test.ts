import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { IconLookupFailureReasonV1 } from "../../src/contracts/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createIconDiskCache, createIconService, type OnlineIconFetcher } from "../../src/server/icons/index.ts";
import type { IconFetchOutcome } from "../../src/server/icons/fetcher.ts";
import { createFileSettingsStore } from "../../src/server/settingsStore.ts";
import { SYNTHETIC_PNG_V1 } from "../helpers/fakeIconUpstream.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-icon-failures-");

afterEach(async () => {
  await harness.cleanup();
});

const MINUTE_MS = 60_000;

function createCountingFetcher(outcomeFor: (domain: string) => IconFetchOutcome) {
  const requestedDomains: string[] = [];
  const fetcher: OnlineIconFetcher = {
    async fetchSiteIcon(domain) {
      requestedDomains.push(domain);
      return outcomeFor(domain);
    },
  };
  return { fetcher, requestedDomains };
}

function createServiceWithClock(fetcher: OnlineIconFetcher) {
  const dataDir = harness.createTempDir();
  const settingsStore = createFileSettingsStore(resolveServerConfig({ dataDir, serveClient: false }, {}));
  let nowMs = Date.parse("2026-03-10T09:00:00.000Z");
  const service = createIconService({
    dataDir,
    settingsStore,
    fetcher,
    localAppExtractor: async () => null,
    now: () => new Date(nowMs),
  });
  return {
    dataDir,
    settingsStore,
    service,
    advance(ms: number) {
      nowMs += ms;
    },
  };
}

const failed = (reason: IconLookupFailureReasonV1): IconFetchOutcome => ({ status: "failed", reason });

describe("retry windows for failed icon lookups (#135)", () => {
  it("retries certificate, network and timeout failures after an hour and keeps other misses for a day", async () => {
    const reasons: Record<string, IconLookupFailureReasonV1> = {
      "certificate.org": "untrusted-certificate",
      "offline.org": "network",
      "slow.org": "timeout",
      "missing.org": "not-found",
      "private.org": "blocked-address",
      "broken.org": "invalid-response",
    };
    const { fetcher, requestedDomains } = createCountingFetcher((domain) => failed(reasons[domain] ?? "network"));
    const { service, advance } = createServiceWithClock(fetcher);
    const domains = Object.keys(reasons);

    for (const domain of domains) {
      expect((await service.resolveSiteIcon(domain)).status).toBe("miss");
    }
    requestedDomains.length = 0;

    advance(59 * MINUTE_MS);
    for (const domain of domains) {
      await service.resolveSiteIcon(domain);
    }
    expect(requestedDomains).toEqual([]);

    advance(2 * MINUTE_MS);
    for (const domain of domains) {
      await service.resolveSiteIcon(domain);
    }
    expect(requestedDomains).toEqual(["certificate.org", "offline.org", "slow.org"]);

    requestedDomains.length = 0;
    advance(24 * 60 * MINUTE_MS);
    for (const domain of domains) {
      await service.resolveSiteIcon(domain);
    }
    expect(requestedDomains).toEqual(domains);
  });

  it("looks up a miss written by an older version again and records the new reason", async () => {
    const { fetcher, requestedDomains } = createCountingFetcher(() => failed("not-found"));
    const { dataDir, service } = createServiceWithClock(fetcher);
    expect((await service.resolveSiteIcon("legacy.org")).status).toBe("miss");
    expect(service.getStatus().failedLookups).toEqual([{ reason: "not-found", count: 1 }]);

    // Older versions wrote misses without a reason.
    const indexPath = path.join(dataDir, "icon-cache", "index.json");
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8")) as { entries: Record<string, unknown>[] };
    for (const entry of index.entries) {
      delete entry["failureReason"];
    }
    fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    expect(service.getStatus()).toMatchObject({ negativeEntryCount: 0, failedLookups: [] });

    requestedDomains.length = 0;
    expect((await service.resolveSiteIcon("legacy.org")).status).toBe("miss");
    expect(requestedDomains).toEqual(["legacy.org"]);
    expect(service.getStatus().failedLookups).toEqual([{ reason: "not-found", count: 1 }]);
  });

  it("does not cache a lookup that stopped because online fetching was turned off", async () => {
    let outcome: IconFetchOutcome = { status: "cancelled" };
    const { fetcher, requestedDomains } = createCountingFetcher(() => outcome);
    const { service } = createServiceWithClock(fetcher);

    expect((await service.resolveSiteIcon("paused.org")).status).toBe("miss");
    expect(service.getStatus().negativeEntryCount).toBe(0);

    outcome = { status: "fetched", bytes: SYNTHETIC_PNG_V1, mimeType: "image/png" };
    expect((await service.resolveSiteIcon("paused.org")).status).toBe("hit");
    expect(requestedDomains).toEqual(["paused.org", "paused.org"]);
  });
});

describe("failed icon lookup counts (#135)", () => {
  it("counts live misses per reason in priority order without naming any site", async () => {
    const dataDir = harness.createTempDir();
    const cache = createIconDiskCache({ dataDir });
    for (const domain of ["alpha-cert.org", "beta-cert.org", "gamma-cert.org"]) {
      await cache.putNegative("site", domain, { reason: "untrusted-certificate" });
    }
    await cache.putNegative("site", "no-icon.org", { reason: "not-found" });
    await cache.putNegative("app", "tinyapp", { reason: "not-found" });
    await cache.putPositive({
      kind: "site",
      key: "cached.org",
      bytes: SYNTHETIC_PNG_V1,
      mimeType: "image/png",
      origin: "online",
    });

    const settingsStore = createFileSettingsStore(resolveServerConfig({ dataDir, serveClient: false }, {}));
    const status = createIconService({ dataDir, settingsStore, cache }).getStatus();

    expect(status.entryCount).toBe(1);
    expect(status.negativeEntryCount).toBe(5);
    expect(status.failedLookups).toEqual([
      { reason: "untrusted-certificate", count: 3 },
      { reason: "not-found", count: 2 },
    ]);
    const serialized = JSON.stringify(status);
    for (const name of ["alpha-cert.org", "no-icon.org", "tinyapp", "cached.org"]) {
      expect(serialized).not.toContain(name);
    }
  });

  it("records the fetcher's reason for a curated app icon and not-found for an app without one", async () => {
    const { fetcher } = createCountingFetcher(() => failed("timeout"));
    const { service } = createServiceWithClock(fetcher);

    expect((await service.resolveAppIcon("Slack")).status).toBe("miss");
    expect((await service.resolveAppIcon("Some Unlisted App")).status).toBe("miss");
    expect(service.getStatus().failedLookups).toEqual([
      { reason: "timeout", count: 1 },
      { reason: "not-found", count: 1 },
    ]);
  });
});

describe("older misses after a clock change (#135)", () => {
  it("retries a miss without a reason even when it looks newer than the current time", async () => {
    const { fetcher, requestedDomains } = createCountingFetcher(() => failed("not-found"));
    const { dataDir, service } = createServiceWithClock(fetcher);
    await service.resolveSiteIcon("legacy.org");

    const indexPath = path.join(dataDir, "icon-cache", "index.json");
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8")) as { entries: Record<string, unknown>[] };
    for (const entry of index.entries) {
      delete entry["failureReason"];
      entry["fetchedAtMs"] = Date.parse("2030-01-01T00:00:00.000Z");
    }
    fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    expect(service.getStatus()).toMatchObject({ negativeEntryCount: 0, failedLookups: [] });

    requestedDomains.length = 0;
    await service.resolveSiteIcon("legacy.org");
    expect(requestedDomains).toEqual(["legacy.org"]);
  });
});
