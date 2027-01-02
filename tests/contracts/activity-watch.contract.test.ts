import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  watcherEvidenceSchema,
  parseApiErrorResponseV1,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  parseTimelineResponseV1,
} from "../../src/contracts/index.ts";

function readContractFixture(fileName: string): unknown {
  const fixturePath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as unknown;
}

describe("ActivityWatch v1 JSON contract fixtures", () => {
  it("round-trips arbitrary nested watcher fields and rejects unrecognized roles", () => {
    const fixture = readContractFixture("watcher-evidence.v1.json");
    expect(watcherEvidenceSchema.parse(fixture)).toEqual(fixture);
    const invalid = JSON.parse(JSON.stringify(fixture).replace("overlapping", "active")) as unknown;
    expect(watcherEvidenceSchema.safeParse(invalid).success).toBe(false);
  });

  it("parses devices.v1.json cleanly and rejects unsorted/mismatched device payloads", () => {
    const raw = readContractFixture("devices.v1.json");
    const parsed = parseDevicesResponseV1(raw);
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.status).toBe("ready");
    expect(parsed.devices).toHaveLength(2);
    expect(parsed.devices[0]?.watchers.afk).toBe("missing");

    expect(() =>
      parseDevicesResponseV1({
        ...parsed,
        devices: [...parsed.devices].reverse(),
      }),
    ).toThrow(/sorted/i);

    expect(() =>
      parseDevicesResponseV1({
        ...parsed,
        status: "missing-watchers",
      }),
    ).toThrow(/status/i);

    expect(() =>
      parseDevicesResponseV1({
        ...parsed,
        devices: [
          {
            deviceId: "bad-device",
            hostname: "bad-device",
            windowBucketId: null,
            afkBucketId: null,
            watchers: { window: "missing", afk: "missing" },
          },
        ],
        status: "missing-watchers",
      }),
    ).toThrow(/at least one/i);
  });

  it("parses device-activity.v1.json cleanly and enforces range, truncation, and state invariants", () => {
    const raw = readContractFixture("device-activity.v1.json");
    const parsed = parseDeviceActivityResponseV1(raw);
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.state).toBe("ok");
    expect(parsed.truncated).toBe(false);
    expect(parsed.windowEvents).toHaveLength(1);
    expect(parsed.idleEvents).toHaveLength(1);

    // truncated must match incompleteRanges.length > 0
    expect(() =>
      parseDeviceActivityResponseV1({
        ...parsed,
        truncated: true,
      }),
    ).toThrow(/truncated/i);

    // event outside [range.start, range.end) rejected
    expect(() =>
      parseDeviceActivityResponseV1({
        ...parsed,
        windowEvents: [
          {
            ...parsed.windowEvents[0],
            start: "2026-03-09T03:59:59.000Z",
          },
        ],
      }),
    ).toThrow(/range\.start/i);

    // empty state cannot carry events
    expect(() =>
      parseDeviceActivityResponseV1({
        ...parsed,
        state: "empty",
      }),
    ).toThrow(/empty/i);

    // missing-watcher state requires missing window watcher
    expect(() =>
      parseDeviceActivityResponseV1({
        ...parsed,
        state: "missing-watcher",
      }),
    ).toThrow(/missing-watcher/i);
  });

  it("parses api-error.v1.json cleanly and rejects unknown codes or versions", () => {
    const raw = readContractFixture("api-error.v1.json");
    const parsed = parseApiErrorResponseV1(raw);
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.code).toBe("activitywatch-auth-required");

    expect(() =>
      parseApiErrorResponseV1({
        ...parsed,
        code: "not-a-real-code",
      }),
    ).toThrow();

    expect(() =>
      parseApiErrorResponseV1({
        ...parsed,
        contractVersion: "2.0",
      }),
    ).toThrow();
  });

  it("parses browser-attribution.v1.json and enforces URL minimization, incognito, and watcher invariants", () => {
    const raw = readContractFixture("browser-attribution.v1.json");
    const parsed = parseTimelineResponseV1(raw);
    expect(parsed.device.watchers.web).toBe("present");
    expect(parsed.device.webBucketIds).toEqual([
      "aw-watcher-web-chrome-work_workstation-alpha",
      "aw-watcher-web-chrome_workstation-alpha",
    ]);
    expect(parsed.spans[0]?.kind).toBe("active");
    if (parsed.spans[0]?.kind === "active") {
      expect(parsed.spans[0].site).toBe("docs.example.test");
      expect(parsed.spans[0].url).toBe("https://docs.example.test/guide");
    }

    // Reject query string, fragment, credentials, whitespace/control chars, or malformed authority/IPv6 in active span URL
    for (const invalidUrl of [
      "https://docs.example.test/guide?token=secret",
      "https://docs.example.test/guide#private-section",
      "https://user:pass@docs.example.test/guide",
      "https:// ",
      "https://docs.example.test/bad\nline",
      "https://[1::2::3]/guide",
      "https://bad..host/guide",
    ]) {
      expect(() =>
        parseTimelineResponseV1({
          ...parsed,
          spans: [
            {
              ...parsed.spans[0],
              url: invalidUrl,
            },
            parsed.spans[1],
          ],
        }),
      ).toThrow(/sanitized/i);
    }

    // Reject unsorted webBucketIds, mismatched watchers.web, or watchers.web="present" without webBucketIds
    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        device: {
          ...parsed.device,
          webBucketIds: [...(parsed.device.webBucketIds ?? [])].reverse(),
        },
      }),
    ).toThrow(/sorted/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        device: {
          ...parsed.device,
          watchers: { ...parsed.device.watchers, web: "missing" },
        },
      }),
    ).toThrow(/watchers\.web/i);

    const { webBucketIds: _omitted, ...deviceWithoutWebBucketIds } = parsed.device;
    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        device: deviceWithoutWebBucketIds,
      }),
    ).toThrow(/webBucketIds/i);

    // Existing v1 incompleteRanges watcher discriminator accepts only "window" | "afk"
    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        truncated: true,
        incompleteRanges: [
          {
            watcher: "web",
            bucketId: "aw-watcher-web-chrome_workstation-alpha",
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T13:30:00.000Z",
            reason: "limit-saturated",
          },
        ],
      }),
    ).toThrow();

    // Optional webIncompleteRanges extension validates cleanly without altering incompleteRanges or truncated
    const withWebIncomplete = parseTimelineResponseV1({
      ...parsed,
      webIncompleteRanges: [
        {
          bucketId: "aw-watcher-web-chrome_workstation-alpha",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:30:00.000Z",
          reason: "read-failed",
        },
      ],
    });
    expect(withWebIncomplete.truncated).toBe(false);
    expect(withWebIncomplete.webIncompleteRanges).toHaveLength(1);

    // Reject incognito web event with non-null URL or site, and reject webEvents under state="missing-watcher"
    const baseActivity = parseDeviceActivityResponseV1(
      readContractFixture("device-activity.v1.json"),
    );
    expect(() =>
      parseDeviceActivityResponseV1({
        ...baseActivity,
        webEvents: [
          {
            eventId: "web:1",
            upstreamEventId: "1",
            bucketId: "aw-watcher-web-chrome_workstation-alpha",
            deviceId: "workstation-alpha",
            browserFamily: "chrome",
            site: "private.example.test",
            url: "https://private.example.test/",
            incognito: true,
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T13:10:00.000Z",
          },
        ],
      }),
    ).toThrow(/incognito/i);

    expect(() =>
      parseDeviceActivityResponseV1({
        ...baseActivity,
        device: {
          ...baseActivity.device,
          windowBucketId: null,
          watchers: { window: "missing", afk: "present" },
        },
        state: "missing-watcher",
        windowEvents: [],
        webEvents: [
          {
            eventId: "web:2",
            upstreamEventId: "2",
            bucketId: "aw-watcher-web-chrome_workstation-alpha",
            deviceId: "workstation-alpha",
            browserFamily: "chrome",
            site: "docs.example.test",
            url: "https://docs.example.test/",
            incognito: false,
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T13:10:00.000Z",
          },
        ],
      }),
    ).toThrow(/webEvents/i);
  });
});
