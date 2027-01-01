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
      status: { ...status, entryCount: 0, negativeEntryCount: 0, totalBytes: 0 },
    });
    expect(cleared.removedCount).toBe(14);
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
