import { describe, expect, it } from "vitest";
import { coverageStops, dayOverview } from "../../src/domain/index.ts";

describe("day overview", () => {
  it("distinguishes the two 01:00s and finds the next interval at a half-open boundary", () => {
    const overview = dayOverview([
      { start: "2026-11-01T05:00:00Z", end: "2026-11-01T06:00:00Z" },
      { start: "2026-11-01T06:00:00Z", end: "2026-11-01T07:00:00Z" },
    ], "America/New_York");
    expect(overview?.ticks[0]?.label).toBe("01:00 (earlier)");
    expect(overview?.ticks[4]?.label).toBe("01:00 (later)");
    expect(overview?.indexAt(0.499)).toBe(0);
    expect(overview?.indexAt(0.5)).toBe(1);
    expect(overview?.indexAt(1)).toBe(1);
  });

  it("leaves missing coverage blank across midnight and uses no ticks for empty data", () => {
    expect(dayOverview([], "UTC")).toBeNull();
    const overview = dayOverview([
      { start: "2026-03-09T23:58:00Z", end: "2026-03-09T23:58:30Z" },
      { start: "2026-03-09T23:59:00Z", end: "2026-03-10T00:00:00Z" },
    ], "UTC");
    expect(overview?.segments[0]?.to).toBe(0.25);
    expect(overview?.segments[1]?.from).toBe(0.5);
    expect(overview?.indexAt(0.3)).toBe(1);
  });

  it("labels a long day at whole hours placed at their true positions (#137)", () => {
    const overview = dayOverview([
      { start: "2026-12-31T23:00:00Z", end: "2027-01-01T01:32:00Z" },
      { start: "2027-01-01T01:32:00Z", end: "2027-01-01T16:21:00Z" },
    ], "Europe/Amsterdam");
    expect(overview?.ticks.map((tick) => tick.label.slice(0, 5))).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00"]);
    // 02:32 local sits 152 of 1080 minutes into the 00:00-18:00 strip.
    expect(overview?.segments[1]?.from).toBeCloseTo(152 / 1080, 10);
    expect(overview?.instantAt(0)).toBe(Date.parse("2026-12-31T23:00:00Z"));
    expect(overview?.instantAt(1)).toBe(Date.parse("2027-01-01T16:21:00Z") - 1);
  });

  it("widens a day that starts mid-hour and keeps jumps inside the captured time (#137)", () => {
    const overview = dayOverview([
      { start: "2026-03-09T04:17:00Z", end: "2026-03-09T11:40:00Z" },
    ], "Asia/Kolkata");
    // 09:47 to 17:10 local needs nine hourly ticks, so the strip steps by two hours from 08:00.
    expect(overview?.ticks.map((tick) => tick.label.slice(0, 5))).toEqual(["08:00", "10:00", "12:00", "14:00", "16:00"]);
    expect(overview?.segments[0]?.from).toBeCloseTo(107 / 600, 10);
    expect(overview?.instantAt(0)).toBe(Date.parse("2026-03-09T04:17:00Z"));
    expect(overview?.indexAt(0)).toBe(0);
  });

  it("keeps whole-hour labels across a spring-forward day (#137)", () => {
    const overview = dayOverview([
      { start: "2026-03-08T05:00:00Z", end: "2026-03-08T12:00:00Z" },
    ], "America/New_York");
    expect(overview?.ticks.map((tick) => tick.label.slice(0, 5))).toEqual(["00:00", "01:00", "03:00", "04:00", "05:00", "06:00", "07:00"]);
  });

  it("resolves each label at a local step across a 30-minute daylight-saving shift (#137)", () => {
    // Lord Howe Island moves from +10:30 to +11:00 at 02:00 local on October 4, 2026.
    const overview = dayOverview([
      { start: "2026-10-03T13:30:00Z", end: "2026-10-04T13:00:00Z" },
    ], "Australia/Lord_Howe");
    expect(overview?.ticks.map((tick) => tick.label.slice(0, 5))).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"]);
    // The first step loses 30 minutes, so 03:00 sits 150 of the day's 1410 minutes in.
    expect(overview?.ticks[1]?.from).toBeCloseTo(150 / 1410, 10);
    expect(overview?.ticks.at(-1)?.to).toBe(1);
    expect(overview?.segments[0]?.to).toBe(1);
  });

  it("keeps both boundaries of a repeated hour at whole steps after a fall-back change (#137)", () => {
    // Amsterdam repeats 02:00-03:00 on October 25, 2026; this day runs from 00:00 to 23:00 local.
    const overview = dayOverview([
      { start: "2026-10-24T22:00:00Z", end: "2026-10-25T22:00:00Z" },
    ], "Europe/Amsterdam");
    expect(overview?.ticks.map((tick) => tick.label.slice(0, 5))).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"]);
    // The strip ends at midnight, 25 real hours in, and its first step holds four of them.
    expect(overview?.ticks[0]?.to).toBeCloseTo(4 / 25, 10);
  });

  it("starts the strip on the reviewed day where the clocks skip midnight (#137)", () => {
    // Santiago moves from 00:00 to 01:00 on September 6, 2026, so the day starts at 01:00.
    const overview = dayOverview([
      { start: "2026-09-06T04:10:00Z", end: "2026-09-06T14:00:00Z" },
    ], "America/Santiago");
    expect(overview?.ticks.map((tick) => tick.label)).toEqual(["01:00", "02:00", "04:00", "06:00", "08:00", "10:00"]);
    expect(overview?.instantAt(0)).toBe(Date.parse("2026-09-06T04:10:00Z"));
  });

  it("shows manual time instead of also counting the observed time it covers", () => {
    const totals = { activeMs: 60, idleMs: 20, unknownMs: 20 };
    expect(coverageStops(totals)).toEqual({ keptEnd: 60, manualEnd: 60, hiddenEnd: 60, idleEnd: 80 });
    expect(coverageStops({ ...totals, activeMs: 50, observedActiveMs: 30, manualEntryMs: 20, hiddenMs: 10 }))
      .toEqual({ keptEnd: 30, manualEnd: 50, hiddenEnd: 60, idleEnd: 80 });
    expect(coverageStops({ activeMs: 0, idleMs: 0, unknownMs: 0 })).toBeNull();
  });
});
