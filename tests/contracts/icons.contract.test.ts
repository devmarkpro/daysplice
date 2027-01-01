import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshRequestV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
} from "../../src/contracts/index.ts";

describe("icon cache v1 JSON contract fixture (#116)", () => {
  it("parses icon-cache-status.v1.json and refresh/clear envelopes", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/icon-cache-status.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
    const status = parseIconCacheStatusResponseV1(raw);
    expect(status.contractVersion).toBe("1.0");
    expect(status.entryCount).toBe(14);
    expect(status.maxEntries).toBe(500);
    expect(status.failedLookups).toEqual([{ reason: "not-found", count: 2 }]);

    expect(parseIconCacheRefreshRequestV1({})).toEqual({ scope: "all" });
    expect(parseIconCacheRefreshRequestV1({ scope: "site", domain: "github.com" })).toEqual({
      scope: "site",
      domain: "github.com",
    });
    expect(parseIconCacheRefreshRequestV1({ scope: "app", app: "Slack" })).toEqual({
      scope: "app",
      app: "Slack",
    });

    const refreshed = parseIconCacheRefreshResponseV1({
      contractVersion: "1.0",
      scope: "all",
      refreshedCount: 10,
      failedCount: 1,
      skippedCount: 3,
      status,
    });
    expect(refreshed.refreshedCount).toBe(10);

    const cleared = parseIconCacheClearResponseV1({
      contractVersion: "1.0",
      removedCount: 14,
      status: { ...status, entryCount: 0, negativeEntryCount: 0, failedLookups: [], totalBytes: 0 },
    });
    expect(cleared.removedCount).toBe(14);
  });

  it("defaults failed lookups to an empty list for a service that predates them", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/icon-cache-status.v1.json");
    const { failedLookups: _omitted, ...olderStatus } = JSON.parse(
      fs.readFileSync(fixturePath, "utf8"),
    ) as Record<string, unknown>;
    expect(parseIconCacheStatusResponseV1(olderStatus).failedLookups).toEqual([]);
  });

  it("accepts failed lookup counts once per reason in priority order, within the negative count", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/icon-cache-status.v1.json");
    const base = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Record<string, unknown>;
    const withLookups = (failedLookups: unknown, negativeEntryCount = 5): unknown => ({
      ...base,
      negativeEntryCount,
      failedLookups,
    });

    expect(
      parseIconCacheStatusResponseV1(
        withLookups([
          { reason: "untrusted-certificate", count: 3 },
          { reason: "not-found", count: 2 },
        ]),
      ).failedLookups,
    ).toHaveLength(2);

    for (const bad of [
      [{ reason: "not-found", count: 1 }, { reason: "untrusted-certificate", count: 1 }],
      [{ reason: "timeout", count: 1 }, { reason: "timeout", count: 1 }],
      [{ reason: "dns-hijack", count: 1 }],
      [{ reason: "network", count: 0 }],
      [{ reason: "network", count: 6 }],
      [{ reason: "network", count: 1 }],
      [{ reason: "network", count: 1, domain: "example.org" }],
    ]) {
      expect(() => parseIconCacheStatusResponseV1(withLookups(bad))).toThrow();
    }
  });

  it("rejects contradictory refresh scopes and unknown fields", () => {
    for (const bad of [
      { scope: "all", domain: "github.com" },
      { scope: "site" },
      { scope: "site", domain: "github.com", app: "Slack" },
      { scope: "app" },
      { scope: "app", domain: "github.com" },
      { scope: "all", extra: true },
    ]) {
      expect(() => parseIconCacheRefreshRequestV1(bad)).toThrow();
    }
  });
});
