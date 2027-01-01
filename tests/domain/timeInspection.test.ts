import { describe, expect, it } from "vitest";
import { getLocalDayRange, inspectTime, lookupClock, zoomAround } from "../../src/domain/index.ts";

const zone = "America/New_York";
const iso = (minute: number) => new Date(Date.UTC(2026, 2, 9, 13, minute)).toISOString();
const instant = (minute: number) => Date.parse(iso(minute));

describe("time inspection", () => {
  it("clips totals but preserves identities, adjacent boundaries and missing evidence", () => {
    const items = [
      { kind: "active", start: iso(0), end: iso(10) },
      { kind: "unknown", start: iso(10), end: iso(15) },
      { kind: "idle", start: iso(15), end: iso(17) },
      { kind: "hidden", start: iso(17), end: iso(18) },
      { kind: "manual-entry", start: iso(20), end: iso(40) },
    ] as const;
    const view = inspectTime(items, { startMs: instant(5), endMs: instant(25) });
    expect(view.totals).toEqual({ active: 600_000, unknown: 300_000, idle: 120_000, hidden: 60_000 });
    expect(view.rows[0]?.item).toBe(items[0]);
    expect(view.at(instant(10))).toBe(1);
    expect(view.at(instant(19))).toBe(-1);
    expect(view.at(instant(25))).toBe(-1);
    expect(view.step(instant(24), 1, false)).toBe(instant(25) - 1);
    expect(view.step(instant(5), -1, true)).toBe(instant(5));
    expect(view.fraction(instant(15))).toBe(0.5);
    expect(() => inspectTime(items, { startMs: 0, endMs: 0 })).toThrow(RangeError);
  });

  it("keeps the two 01:30s separate and refuses the skipped 02:30", () => {
    const date = "2026-11-01";
    const repeated = lookupClock(date, zone, "01:30", "");
    expect(repeated.instantMs).toBeNull();
    expect(repeated.candidates).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
    expect(lookupClock(date, zone, "01:30", repeated.candidates[1] ?? "").instantMs)
      .toBe(Date.parse("2026-11-01T06:30Z"));
    expect(lookupClock("2026-03-08", zone, "02:30", "").candidates).toEqual([]);
    expect(lookupClock("2026-03-09", zone, "09:00:01", "").instantMs).toBe(instant(0) + 1000);
    for (const invalid of ["9:30", "25:00", "12:70", "13:01:04.123"]) {
      expect(lookupClock(date, zone, invalid, "")).toMatchObject({ valid: false, instantMs: null });
    }
  });

  it("clips an overnight capture at local midnight and rejects unresolved overlaps", () => {
    const day = getLocalDayRange("2026-03-10", zone);
    const capture = { start: "2026-03-11T03:55:00.000Z", end: "2026-03-11T04:10:00.000Z", kind: "active" } as const;
    expect(inspectTime([capture], day).totals.active).toBe(300_000);
    expect(inspectTime([capture], getLocalDayRange("2026-03-11", zone)).totals.active).toBe(600_000);
    expect(() => inspectTime([capture, capture], day)).toThrow(/resolved intervals/);
  });

  it.each(["2026-03-08", "2026-11-01"])("keeps zoom inside the local day on %s", (date) => {
    const day = getLocalDayRange(date, zone);
    expect(zoomAround(day, day.startMs, 15)).toEqual({ startMs: day.startMs, endMs: day.startMs + 900_000 });
    expect(zoomAround(day, day.endMs - 1, 60)).toEqual({ startMs: day.endMs - 3_600_000, endMs: day.endMs });
  });
});
