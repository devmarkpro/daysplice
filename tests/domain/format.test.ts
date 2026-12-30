import { describe, expect, it } from "vitest";
import {
  formatDurationMs,
  formatLocalDateLabel,
  formatLocalTimeInTimeZone,
  formatShortLocalDateLabel,
  getObservedCoverageTotalMs,
  reconstructObservedTimeline,
  summarizeObservedApps,
} from "../../src/domain/index.ts";

describe("domain display formatting and observed app summary", () => {
  it("formats zero, sub-minute, minute, exact-hour, and hour+minute durations without pre-rounding", () => {
    expect(formatDurationMs(0)).toBe("0m");
    expect(formatDurationMs(25_000)).toBe("25s");
    expect(formatDurationMs(75_000)).toBe("1m");
    expect(formatDurationMs(15 * 60_000)).toBe("15m");
    expect(formatDurationMs(60 * 60_000)).toBe("1h");
    expect(formatDurationMs(380 * 60_000)).toBe("6h 20m");
    expect(() => formatDurationMs(-1)).toThrow(RangeError);
  });

  it("formats local times and date labels in the explicit reporting timezone including 24:00 day ends", () => {
    expect(formatLocalTimeInTimeZone("2026-03-11T03:55:00.000Z", "America/New_York")).toBe("23:55");
    expect(
      formatLocalTimeInTimeZone("2026-03-11T04:00:00.000Z", "America/New_York", {
        isRangeEnd: true,
        rangeEndIso: "2026-03-11T04:00:00.000Z",
      }),
    ).toBe("24:00");
    expect(formatLocalTimeInTimeZone("2026-03-11T04:00:00.000Z", "America/New_York")).toBe("00:00");
    expect(formatLocalDateLabel("2026-03-09", "America/New_York")).toBe("Monday, March 9, 2026");
    expect(formatShortLocalDateLabel("2026-03-09", "America/New_York")).toBe("Mon, Mar 9");
  });

  it("aggregates active spans per app from exact milliseconds before computing shares and excludes idle/unknown", () => {
    const timeline = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-03-10",
      },
      windowEvents: [
        {
          eventId: "w1",
          bucketId: "b1",
          deviceId: "workstation-alpha",
          app: "Terminal",
          title: "t1",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T09:00:25.000Z",
        },
        {
          eventId: "w2",
          bucketId: "b1",
          deviceId: "workstation-alpha",
          app: "Terminal",
          title: "t2",
          start: "2026-03-10T09:00:30.000Z",
          end: "2026-03-10T09:00:55.000Z",
        },
        {
          eventId: "w3",
          bucketId: "b1",
          deviceId: "workstation-alpha",
          app: "Code Studio",
          title: "c1",
          start: "2026-03-10T09:01:00.000Z",
          end: "2026-03-10T09:01:50.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "a1",
          bucketId: "b2",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T09:00:25.000Z",
        },
        {
          eventId: "a2",
          bucketId: "b2",
          deviceId: "workstation-alpha",
          status: "afk",
          start: "2026-03-10T09:00:25.000Z",
          end: "2026-03-10T09:00:30.000Z",
        },
        {
          eventId: "a3",
          bucketId: "b2",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T09:00:30.000Z",
          end: "2026-03-10T09:01:50.000Z",
        },
      ],
    });

    // Code Studio (50s) and Terminal (25s + 25s = 50s) tie on exact ms -> Code Studio precedes Terminal lexicographically
    expect(summarizeObservedApps(timeline.spans)).toEqual([
      { app: "Code Studio", kind: "app", durationMs: 50_000, percent: 50, spanCount: 1 },
      { app: "Terminal", kind: "app", durationMs: 50_000, percent: 50, spanCount: 2 },
    ]);
    expect(getObservedCoverageTotalMs(timeline.totals)).toBe(110_000);
  });

  it("replaces browser app duration with attributed site duration without double counting", () => {
    const timeline = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        reportingTimeZone: "UTC",
        localDate: "2026-03-10",
      },
      windowEvents: [
        {
          eventId: "w1",
          bucketId: "b1",
          deviceId: "workstation-alpha",
          app: "Google Chrome",
          title: "Browser session (synthetic)",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T10:00:00.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "a1",
          bucketId: "b2",
          deviceId: "workstation-alpha",
          status: "not-afk",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T10:00:00.000Z",
        },
      ],
      webEvents: [
        {
          eventId: "web1",
          bucketId: "aw-watcher-web-chrome_workstation-alpha",
          deviceId: "workstation-alpha",
          url: "https://docs.example.test/api?token=1#top",
          start: "2026-03-10T09:00:00.000Z",
          end: "2026-03-10T09:45:00.000Z",
        },
      ],
    });

    const summary = summarizeObservedApps(timeline.spans);
    expect(summary).toEqual([
      { app: "docs.example.test", kind: "site", durationMs: 45 * 60_000, percent: 75, spanCount: 1 },
      { app: "Google Chrome", kind: "app", durationMs: 15 * 60_000, percent: 25, spanCount: 1 },
    ]);
    expect(summary.reduce((sum, item) => sum + item.durationMs, 0)).toBe(timeline.totals.activeMs);
  });
});
