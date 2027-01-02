import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONFIG_SETTING_KEYS,
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_REVIEW_SETTINGS_V1,
  FOLD_GAPS_UNDER_SECONDS_ERROR,
  parsePatchSettingsRequestV1,
  parseSettingsResponseV1,
} from "../../src/contracts/index.ts";

describe("settings v1 JSON contract fixture (#115)", () => {
  it("parses the plain JSON fixture cleanly and defaults missing review settings", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/settings.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

    const parsed = parseSettingsResponseV1(raw);
    expect(parsed.contractVersion).toBe("1.0");
    expect(parsed.settings.icons).toEqual(DEFAULT_ICON_SETTINGS_V1);
    expect(parsed.settings.review).toEqual(DEFAULT_REVIEW_SETTINGS_V1);
    expect(parsed.service.hasActivityWatchApiKey).toBe(false);
    expect(parsed.service.mcpTokenCount).toBe(1);
    expect(parsed.paths.configPermissionsOk).toBe(true);

    // Older v1 payloads without `review` default cleanly to 1 second.
    const legacy = structuredClone(raw) as { settings: { icons: unknown; review?: unknown } };
    delete legacy.settings.review;
    expect(parseSettingsResponseV1(legacy).settings.review).toEqual(DEFAULT_REVIEW_SETTINGS_V1);
  });

  it("validates partial PATCH payloads and rejects empty, unknown, out-of-range, or sensitive fields", () => {
    expect(parsePatchSettingsRequestV1({ icons: { fetchOnline: false } })).toEqual({
      icons: { fetchOnline: false },
    });
    expect(parsePatchSettingsRequestV1({ icons: { enabled: false, source: "duckduckgo" } })).toEqual({
      icons: { enabled: false, source: "duckduckgo" },
    });
    expect(parsePatchSettingsRequestV1({ review: { foldGapsUnderSeconds: 0 } })).toEqual({
      review: { foldGapsUnderSeconds: 0 },
    });
    expect(parsePatchSettingsRequestV1({ review: { foldGapsUnderSeconds: 10 } })).toEqual({
      review: { foldGapsUnderSeconds: 10 },
    });
    expect(parsePatchSettingsRequestV1({ review: { foldGapsUnderSeconds: 60 } })).toEqual({
      review: { foldGapsUnderSeconds: 60 },
    });

    // Empty PATCH payloads are rejected
    expect(() => parsePatchSettingsRequestV1({})).toThrow();
    expect(() => parsePatchSettingsRequestV1({ icons: {} })).toThrow();
    expect(() => parsePatchSettingsRequestV1({ review: {} })).toThrow();

    // Out-of-range or fractional review.foldGapsUnderSeconds values are rejected with a clear range message
    for (const invalidSeconds of [-1, 2.5, 61, Number.NaN, "10"]) {
      expect(() =>
        parsePatchSettingsRequestV1({ review: { foldGapsUnderSeconds: invalidSeconds } }),
      ).toThrow(FOLD_GAPS_UNDER_SECONDS_ERROR);
    }

    // Sensitive or startup-only fields are strictly rejected
    for (const forbidden of [
      { mcpTokens: [] },
      { activityWatchApiKey: "secret-key" },
      { uiBootstrapSecret: "secret-bootstrap" },
      { reportingTimeZone: "UTC" },
      { activityWatchUrl: "http://127.0.0.1:5600" },
      { host: "0.0.0.0", port: 8080 },
      { executablePath: "/bin/sh" },
      { icons: { fetchOnline: true, extra: "nope" } },
      { icons: { source: "evil-provider" } },
      { review: { foldGapsUnderSeconds: 1, extra: "nope" } },
    ]) {
      expect(() => parsePatchSettingsRequestV1(forbidden)).toThrow();
    }
  });

  it("lists only non-secret allowlisted dot-path CLI setting keys", () => {
    expect(CONFIG_SETTING_KEYS).toEqual([
      "reportingTimeZone",
      "activityWatchUrl",
      "icons.enabled",
      "icons.fetchOnline",
      "icons.source",
      "review.foldGapsUnderSeconds",
    ]);
    expect(CONFIG_SETTING_KEYS).not.toContain("activityWatchApiKey");
    expect(CONFIG_SETTING_KEYS).not.toContain("mcpTokens");
    expect(CONFIG_SETTING_KEYS).not.toContain("uiBootstrapSecret");
  });
});
