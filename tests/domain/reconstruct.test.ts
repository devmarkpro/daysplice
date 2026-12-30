import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseIntervalVectorSuiteV1 } from "../../src/contracts/index.ts";
import {
  addCalendarDays,
  assertValidReportingTimeZone,
  getLocalDayRange,
  getLocalDayStartMs,
  isValidIsoDate,
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
} from "../../src/domain/index.ts";

const VECTORS_FIXTURE_PATH = path.resolve(
  process.cwd(),
  "fixtures/contracts/interval-vectors.v1.json",
);

interface TemporalGlobalShape {
  readonly PlainDate: {
    from(isoDate: string): {
      toZonedDateTime(timeZone: string): {
        readonly epochMilliseconds: number;
      };
    };
  };
}

describe("pure domain timezone and canonical day boundaries", () => {
  it("matches native Temporal start-of-day instants across standard, DST, midnight-DST, and fractional-offset zones", () => {
    const temporal = (globalThis as unknown as { readonly Temporal?: TemporalGlobalShape })
      .Temporal;
    expect(temporal).toBeDefined();
    if (temporal === undefined) {
      return;
    }

    const cases: readonly { readonly timeZone: string; readonly localDate: string }[] = [
      { timeZone: "UTC", localDate: "2026-03-10" },
      { timeZone: "America/New_York", localDate: "2026-03-08" }, // 23h spring-forward at 02:00
      { timeZone: "America/New_York", localDate: "2026-03-09" },
      { timeZone: "America/New_York", localDate: "2026-11-01" }, // 25h fall-back at 02:00
      { timeZone: "America/New_York", localDate: "2026-11-02" },
      { timeZone: "Europe/Berlin", localDate: "2026-03-29" }, // 23h spring-forward
      { timeZone: "Europe/Berlin", localDate: "2026-10-25" }, // 25h fall-back
      { timeZone: "America/Havana", localDate: "2026-03-08" }, // midnight spring-forward 00:00 -> 01:00
      { timeZone: "America/Havana", localDate: "2026-11-01" }, // midnight fall-back
      { timeZone: "Asia/Kolkata", localDate: "2026-03-10" }, // +05:30
      { timeZone: "Pacific/Chatham", localDate: "2026-04-05" }, // +13:45 -> +12:45
      { timeZone: "Australia/Lord_Howe", localDate: "2026-04-05" }, // 30-min DST transition
      { timeZone: "Pacific/Kiritimati", localDate: "2026-03-10" }, // +14:00
      { timeZone: "Pacific/Pago_Pago", localDate: "2026-03-10" }, // -11:00
    ];

    for (const testCase of cases) {
      const expectedStartMs = temporal.PlainDate.from(testCase.localDate).toZonedDateTime(
        testCase.timeZone,
      ).epochMilliseconds;
      const expectedEndMs = temporal.PlainDate.from(
        addCalendarDays(testCase.localDate, 1),
      ).toZonedDateTime(testCase.timeZone).epochMilliseconds;

      expect(
        getLocalDayStartMs(testCase.localDate, testCase.timeZone),
        `${testCase.timeZone} ${testCase.localDate}`,
      ).toBe(expectedStartMs);

      const range = getLocalDayRange(testCase.localDate, testCase.timeZone);
      expect(range.startMs).toBe(expectedStartMs);
      expect(range.endMs).toBe(expectedEndMs);
      expect(range.durationMs).toBe(expectedEndMs - expectedStartMs);
    }

    expect(getLocalDayRange("2026-03-08", "America/New_York").durationMs).toBe(23 * 60 * 60 * 1000);
    expect(getLocalDayRange("2026-11-01", "America/New_York").durationMs).toBe(25 * 60 * 60 * 1000);
    expect(getLocalDayRange("2026-03-08", "America/Havana").durationMs).toBe(23 * 60 * 60 * 1000);
    expect(getLocalDayRange("2026-04-05", "Australia/Lord_Howe").durationMs).toBe(
      24.5 * 60 * 60 * 1000,
    );
  });

  it("validates calendar dates and IANA reporting timezones strictly", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("0099-03-10")).toBe(true);
    expect(addCalendarDays("0099-12-31", 1)).toBe("0100-01-01");
    expect(getLocalDayRange("0099-03-10", "UTC").start).toBe("0099-03-10T00:00:00.000Z");
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-04-31")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("not-a-date")).toBe(false);

    expect(assertValidReportingTimeZone("America/New_York")).toBe("America/New_York");
    expect(() => assertValidReportingTimeZone("")).toThrow(RangeError);
    expect(() => assertValidReportingTimeZone(" UTC ")).toThrow(RangeError);
    expect(() => assertValidReportingTimeZone("Mars/Olympus")).toThrow(RangeError);
    expect(() => addCalendarDays("2026-03-10", 1.5)).toThrow(RangeError);
  });
});

describe("reconstructObservedTimeline against v1 contract vectors", () => {
  const suite = parseIntervalVectorSuiteV1(
    JSON.parse(fs.readFileSync(VECTORS_FIXTURE_PATH, "utf8")),
  );

  it.each(suite.cases.map((vectorCase) => [vectorCase.id, vectorCase] as const))(
    "reproduces expected output for vector %s",
    (_id, vectorCase) => {
      const reconstructed = reconstructObservedTimeline(vectorCase.input);
      expect(reconstructed).toEqual(vectorCase.expected);

      // Reversing input order must yield identical deterministic results
      const reversed = reconstructObservedTimeline({
        query: vectorCase.input.query,
        windowEvents: [...vectorCase.input.windowEvents].reverse(),
        idleEvents: [...vectorCase.input.idleEvents].reverse(),
      });
      expect(reversed).toEqual(vectorCase.expected);
    },
  );
});

describe("reconstructObservedTimeline edge cases", () => {
  it("coalesces a single window event split across touching not-afk intervals and keeps interrupted same-app docs chronological", () => {
    const result = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-03-10",
      },
      windowEvents: [
        {
          eventId: "win-outer",
          bucketId: "aw-watcher-window_workstation-alpha",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "Atlas - main.ts (synthetic)",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T09:30:00.000Z",
        },
        {
          eventId: "win-inner",
          bucketId: "aw-watcher-window_workstation-alpha",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "Atlas - modal.ts (synthetic)",
          start: "2026-03-10T09:15:00.000Z",
          end: "2026-03-10T09:20:00.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "afk-1",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T09:10:00.000Z",
        },
        {
          eventId: "afk-2",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T09:10:00.000Z",
          end: "2026-03-10T09:30:00.000Z",
        },
      ],
    });

    expect(result.totals).toEqual({ activeMs: 30 * 60 * 1000, idleMs: 0, unknownMs: 0 });
    expect(result.spans).toHaveLength(1);
    const activeSpan = result.spans[0];
    expect(activeSpan?.kind).toBe("active");
    if (activeSpan?.kind === "active") {
      // [09:00, 09:10) and [09:10, 09:15) coalesce into one [09:00, 09:15) win-outer source
      expect(activeSpan.sources.map((s) => [s.eventId, s.start, s.end])).toEqual([
        ["win-outer", "2026-03-10T09:00:00.000Z", "2026-03-10T09:15:00.000Z"],
        ["win-inner", "2026-03-10T09:15:00.000Z", "2026-03-10T09:20:00.000Z"],
        ["win-outer", "2026-03-10T09:20:00.000Z", "2026-03-10T09:30:00.000Z"],
      ]);
    }
  });

  it("merges overlapping idle and missing-window spans across range boundaries with continuation flags and sorted IDs", () => {
    const result = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: "America/New_York",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T11:00:00.000Z",
      },
      windowEvents: [],
      idleEvents: [
        {
          eventId: "afk-z",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "afk",
          start: "2026-03-10T09:45:00.000Z",
          end: "2026-03-10T10:20:00.000Z",
        },
        {
          eventId: "afk-a",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "afk",
          start: "2026-03-10T10:15:00.000Z",
          end: "2026-03-10T10:30:00.000Z",
        },
        {
          eventId: "not-afk-b",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T10:30:00.000Z",
          end: "2026-03-10T11:15:00.000Z",
        },
        {
          eventId: "not-afk-a",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T10:40:00.000Z",
          end: "2026-03-10T10:55:00.000Z",
        },
      ],
    });

    expect(result.totals).toEqual({
      activeMs: 0,
      idleMs: 30 * 60 * 1000,
      unknownMs: 30 * 60 * 1000,
    });
    expect(result.spans).toEqual([
      {
        kind: "idle",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T10:30:00.000Z",
        durationMs: 30 * 60 * 1000,
        continuesBefore: true,
        continuesAfter: false,
        sourceEventIds: ["afk-a", "afk-z"],
      },
      {
        kind: "unknown",
        reason: "missing-window-data",
        start: "2026-03-10T10:30:00.000Z",
        end: "2026-03-10T11:00:00.000Z",
        durationMs: 30 * 60 * 1000,
        continuesBefore: false,
        continuesAfter: true,
        sources: [],
        sourceEventIds: ["not-afk-a", "not-afk-b"],
      },
    ]);
  });

  it("rejects timestamps without explicit timezone offsets and reversed or invalid ranges", () => {
    expect(() =>
      resolveObservedTimelineRange({
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        start: "2026-03-10T09:00:00",
        end: "2026-03-10T10:00:00Z",
      }),
    ).toThrow(RangeError);

    expect(() =>
      resolveObservedTimelineRange({
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        start: "2026-03-10T10:00:00.000Z",
        end: "2026-03-10T10:00:00.000Z",
      }),
    ).toThrow(RangeError);

    expect(() =>
      resolveObservedTimelineRange({
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-02-29",
      }),
    ).toThrow(RangeError);

    expect(() =>
      reconstructObservedTimeline({
        query: {
          kind: "local-day",
          deviceId: "workstation-alpha",
          reportingTimeZone: "UTC",
          localDate: "2026-03-10",
        },
        windowEvents: [
          {
            eventId: "bad-win",
            bucketId: "aw-watcher-window_workstation-alpha",
            deviceId: "workstation-alpha",
            app: "Terminal",
            title: "Synthetic",
            start: "2026-03-10T10:00:00.000Z",
            end: "2026-03-10T09:59:00.000Z",
          },
        ],
        idleEvents: [],
      }),
    ).toThrow(RangeError);
  });

  it("handles large overlapping window batches in O(N log N) time without losing exact ownership", () => {
    const count = 10_000;
    const baseMs = Date.parse("2026-03-10T08:00:00.000Z");
    const commonEnd = new Date(baseMs + count * 1000 + 60_000).toISOString();
    const windowEvents = Array.from({ length: count }, (_, index) => ({
      eventId: `win-burst-${String(index).padStart(5, "0")}`,
      bucketId: "aw-watcher-window_workstation-alpha",
      deviceId: "workstation-alpha",
      app: index % 2 === 0 ? "Code Studio" : "Terminal",
      title: `Atlas - file-${String(index)}.ts (synthetic)`,
      start: new Date(baseMs + index * 1000).toISOString(),
      end: commonEnd,
    }));

    const startWall = performance.now();
    const result = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-03-10",
      },
      windowEvents,
      idleEvents: [
        {
          eventId: "afk-burst-1",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: new Date(baseMs).toISOString(),
          end: commonEnd,
        },
      ],
    });
    const elapsedMs = performance.now() - startWall;

    expect(elapsedMs).toBeLessThan(2_000);
    expect(result.totals.activeMs).toBe(count * 1000 + 60_000);
    expect(result.spans).toHaveLength(count);
    const lastSpan = result.spans[result.spans.length - 1];
    expect(lastSpan?.kind).toBe("active");
    if (lastSpan?.kind === "active") {
      expect(lastSpan.durationMs).toBe(61_000);
      expect(lastSpan.sources[0]?.eventId).toBe(`win-burst-${String(count - 1).padStart(5, "0")}`);
    }
  });

  it("treats uncertainIdleRanges as unconfirmed idle status without overriding confirmed afk", () => {
    const result = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-03-10",
      },
      windowEvents: [
        {
          eventId: "win-unc-1",
          bucketId: "aw-watcher-window_workstation-alpha",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "Atlas - uncertain.ts (synthetic)",
          start: "2026-03-10T08:00:00.000Z",
          end: "2026-03-10T10:00:00.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "afk-unc-not-afk",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T08:00:00.000Z",
          end: "2026-03-10T10:00:00.000Z",
        },
        {
          eventId: "afk-unc-confirmed-idle",
          bucketId: "aw-watcher-afk_workstation-alpha",
          deviceId: "workstation-alpha",
          status: "afk",
          start: "2026-03-10T09:10:00.000Z",
          end: "2026-03-10T09:20:00.000Z",
        },
      ],
      uncertainIdleRanges: [
        {
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T10:00:00.000Z",
        },
      ],
    });

    expect(result.totals).toEqual({
      activeMs: 60 * 60 * 1000,
      idleMs: 10 * 60 * 1000,
      unknownMs: 50 * 60 * 1000,
    });
    expect(result.spans.map((span) => [span.kind, span.start, span.end])).toEqual([
      ["active", "2026-03-10T08:00:00.000Z", "2026-03-10T09:00:00.000Z"],
      ["unknown", "2026-03-10T09:00:00.000Z", "2026-03-10T09:10:00.000Z"],
      ["idle", "2026-03-10T09:10:00.000Z", "2026-03-10T09:20:00.000Z"],
      ["unknown", "2026-03-10T09:20:00.000Z", "2026-03-10T10:00:00.000Z"],
    ]);
  });
});
