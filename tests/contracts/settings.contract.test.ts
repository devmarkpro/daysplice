import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONFIG_SETTING_KEYS,
  DEFAULT_ICON_SETTINGS_V1,
  parsePatchSettingsRequestV1,
  parseSettingsResponseV1,
} from "../../src/contracts/index.ts";

describe("settings v1 JSON contract fixture (#115)", () => {
  it("parses the plain JSON fixture cleanly", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/settings.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

    const parsed = parseSettingsResponseV1(raw);
    expect(parsed.contractVersion).toBe("1.0");
    expect(parsed.settings.icons).toEqual(DEFAULT_ICON_SETTINGS_V1);
    expect(parsed.service.hasActivityWatchApiKey).toBe(false);
    expect(parsed.service.mcpTokenCount).toBe(1);
    expect(parsed.paths.configPermissionsOk).toBe(true);
  });

  it("validates partial PATCH payloads and rejects empty, unknown, or sensitive fields", () => {
    expect(parsePatchSettingsRequestV1({ icons: { fetchOnline: false } })).toEqual({
      icons: { fetchOnline: false },
    });
    expect(parsePatchSettingsRequestV1({ icons: { enabled: false, source: "duckduckgo" } })).toEqual({
      icons: { enabled: false, source: "duckduckgo" },
    });

    // Empty PATCH payloads are rejected
    expect(() => parsePatchSettingsRequestV1({})).toThrow();
    expect(() => parsePatchSettingsRequestV1({ icons: {} })).toThrow();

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
    ]);
    expect(CONFIG_SETTING_KEYS).not.toContain("activityWatchApiKey");
    expect(CONFIG_SETTING_KEYS).not.toContain("mcpTokens");
    expect(CONFIG_SETTING_KEYS).not.toContain("uiBootstrapSecret");
  });
});
