import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
} from "../../src/contracts/index.ts";

function readContractFixture(fileName: string): unknown {
  const fixturePath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as unknown;
}

describe("ActivityWatch v1 JSON contract fixtures", () => {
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
});
