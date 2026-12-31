import { describe, expect, it } from "vitest";
import { coverageStops, dayOverview } from "../../src/domain/index.ts";

describe("day overview", () => {
  it("distinguishes the two 01:00s and finds the next interval at a half-open boundary", () => {
    const overview = dayOverview([
      { start: "2026-11-01T05:00:00Z", end: "2026-11-01T06:00:00Z" },
      { start: "2026-11-01T06:00:00Z", end: "2026-11-01T07:00:00Z" },
    ], "America/New_York");
    expect(overview?.ticks[0]).toBe("01:00 (earlier)");
    expect(overview?.ticks[4]).toBe("01:00 (later)");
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

  it("shows manual time instead of also counting the observed time it covers", () => {
    const totals = { activeMs: 60, idleMs: 20, unknownMs: 20 };
    expect(coverageStops(totals)).toEqual({ keptEnd: 60, manualEnd: 60, hiddenEnd: 60, idleEnd: 80 });
    expect(coverageStops({ ...totals, activeMs: 50, observedActiveMs: 30, manualEntryMs: 20, hiddenMs: 10 }))
      .toEqual({ keptEnd: 30, manualEnd: 50, hiddenEnd: 60, idleEnd: 80 });
    expect(coverageStops({ activeMs: 0, idleMs: 0, unknownMs: 0 })).toBeNull();
  });
});
