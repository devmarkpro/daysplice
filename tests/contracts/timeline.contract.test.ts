import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseTimelineHttpQueryV1,
  parseTimelineResponseV1,
} from "../../src/contracts/index.ts";

const FIXTURE_PATH = path.resolve(process.cwd(), "fixtures/contracts/timeline.v1.json");

const FORBIDDEN_PERSONAL_DATA_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\/Users\/[^/\s]+/,
  /\/home\/[^/\s]+/,
  /[A-Z]:\\Users\\[^\\\s]+/i,
  /https?:\/\/(?!example\.invalid\b)/i,
];

describe("timeline v1 JSON contract fixture", () => {
  const rawText = fs.readFileSync(FIXTURE_PATH, "utf8");
  const parsed = parseTimelineResponseV1(JSON.parse(rawText));

  it("parses timeline.v1.json cleanly without personal activity leaks", () => {
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.basis).toBe("observed");
    expect(parsed.reportingTimeZone).toBe("America/New_York");
    expect(parsed.query).toEqual({ kind: "local-day", localDate: "2026-03-11" });
    expect(parsed.spans).toHaveLength(3);
    expect(parsed.totals).toEqual({
      activeMs: 600_000,
      idleMs: 600_000,
      unknownMs: 300_000,
    });

    for (const pattern of FORBIDDEN_PERSONAL_DATA_PATTERNS) {
      expect(rawText).not.toMatch(pattern);
    }
  });

  it("validates local-day and half-open-range HTTP query parameters strictly", () => {
    expect(
      parseTimelineHttpQueryV1({
        deviceId: "workstation-alpha",
        date: "0099-03-10",
      }),
    ).toEqual({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "0099-03-10",
    });

    expect(
      parseTimelineHttpQueryV1({
        deviceId: "workstation-alpha",
        date: "2026-03-10",
      }),
    ).toEqual({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-10",
    });

    expect(
      parseTimelineHttpQueryV1({
        deviceId: "workstation-alpha",
        start: "2026-03-10T09:15:00.000Z",
        end: "2026-03-10T09:45:00.000Z",
      }),
    ).toEqual({
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      start: "2026-03-10T09:15:00.000Z",
      end: "2026-03-10T09:45:00.000Z",
    });

    // Reject mixed, partial, unknown, invalid calendar date, or reversed range queries
    for (const badQuery of [
      { deviceId: "workstation-alpha" },
      { deviceId: "workstation-alpha", date: "2026-02-29" },
      {
        deviceId: "workstation-alpha",
        date: "2026-03-10",
        start: "2026-03-10T09:00:00.000Z",
        end: "2026-03-10T10:00:00.000Z",
      },
      { deviceId: "workstation-alpha", start: "2026-03-10T09:00:00.000Z" },
      {
        deviceId: "workstation-alpha",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T09:00:00.000Z",
      },
      { deviceId: "workstation-alpha", date: "2026-03-10", extra: "nope" },
    ]) {
      expect(() => parseTimelineHttpQueryV1(badQuery)).toThrow();
    }
  });

  it("rejects tampered totals, out-of-range or overlapping spans, and invalid state combinations", () => {
    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        totals: { ...parsed.totals, activeMs: 999 },
      }),
    ).toThrow(/totals/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        truncated: true,
      }),
    ).toThrow(/truncated/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        state: "empty",
      }),
    ).toThrow(/empty/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        state: "missing-watcher",
      }),
    ).toThrow(/missing-watcher/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        spans: [
          {
            ...parsed.spans[0],
            start: "2026-03-11T03:59:00.000Z",
            durationMs: 660_000,
          },
        ],
        totals: { activeMs: 660_000, idleMs: 0, unknownMs: 0 },
      }),
    ).toThrow(/range\.start/i);

    expect(() =>
      parseTimelineResponseV1({
        ...parsed,
        spans: [
          parsed.spans[1],
          {
            kind: "idle",
            start: "2026-03-11T13:20:00.000Z",
            end: "2026-03-11T13:30:00.000Z",
            durationMs: 600_000,
            continuesBefore: false,
            continuesAfter: false,
            sourceEventIds: ["aw-watcher-afk_workstation-alpha:2026"],
          },
        ],
        totals: { activeMs: 0, idleMs: 1_200_000, unknownMs: 0 },
      }),
    ).toThrow(/overlapping/i);
  });
});
