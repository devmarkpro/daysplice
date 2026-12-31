import { describe, expect, it } from "vitest";
import {
  addCalendarMonths,
  countInclusiveCalendarDays,
  formatLocalCustomRangeLabel,
  formatLocalMonthLabel,
  formatLocalQuarterLabel,
  formatLocalYearLabel,
  getDaysInMonth,
  getIsoWeekKeyForDate,
  getLocalCustomRange,
  getLocalMonthRange,
  getLocalQuarterRange,
  getLocalWeekDates,
  getLocalYearRange,
  isLeapYear,
  isValidIsoMonthKey,
  isValidIsoQuarterKey,
  isValidIsoYearKey,
  MAX_LONG_RANGE_DAYS,
  selectAdaptiveRollupGranularity,
  stepIsoMonthKey,
  stepIsoQuarterKey,
  stepIsoYearKey,
} from "../../src/domain/index.ts";

interface TemporalPlainDateLike {
  toZonedDateTime(tz: string): { readonly epochMilliseconds: number };
}
interface TemporalNamespaceLike {
  readonly PlainDate: {
    from(isoDate: string): TemporalPlainDateLike;
  };
}

function getNativeTemporal(): TemporalNamespaceLike | null {
  const candidate = (globalThis as { readonly Temporal?: TemporalNamespaceLike }).Temporal;
  return candidate?.PlainDate !== undefined ? candidate : null;
}

describe("calendar horizon bounds and helpers", () => {
  it("handles leap years and month lengths accurately", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2100)).toBe(false);

    expect(getDaysInMonth(2024, 2)).toBe(29);
    expect(getDaysInMonth(2026, 2)).toBe(28);
    expect(getDaysInMonth(2026, 4)).toBe(30);
    expect(getDaysInMonth(2026, 3)).toBe(31);
  });

  it("validates ISO month, quarter, and year keys strictly", () => {
    expect(isValidIsoMonthKey("2026-03")).toBe(true);
    expect(isValidIsoMonthKey("2026-00")).toBe(false);
    expect(isValidIsoMonthKey("2026-13")).toBe(false);
    expect(isValidIsoMonthKey("2026-3")).toBe(false);

    expect(isValidIsoQuarterKey("2026-Q1")).toBe(true);
    expect(isValidIsoQuarterKey("2026-Q4")).toBe(true);
    expect(isValidIsoQuarterKey("2026-Q0")).toBe(false);
    expect(isValidIsoQuarterKey("2026-Q5")).toBe(false);

    expect(isValidIsoYearKey("2026")).toBe(true);
    expect(isValidIsoYearKey("26")).toBe(false);
  });

  it("resolves exact Month, Quarter, and Year half-open UTC bounds across DST and leap years", () => {
    const ny = "America/New_York";
    const ams = "Europe/Amsterdam";
    const havana = "America/Havana";

    // Leap-year February (29 days) vs standard February (28 days)
    const feb2024 = getLocalMonthRange("2024-02", ny);
    expect(feb2024.dayCount).toBe(29);
    expect(feb2024.startDate).toBe("2024-02-01");
    expect(feb2024.endDate).toBe("2024-02-29");
    expect(feb2024.durationMs).toBe(29 * 24 * 60 * 60_000);

    const feb2026 = getLocalMonthRange("2026-02-15", ny);
    expect(feb2026.monthKey).toBe("2026-02");
    expect(feb2026.dayCount).toBe(28);
    expect(feb2026.durationMs).toBe(28 * 24 * 60 * 60_000);

    // Spring-forward month in America/New_York (2026-03-08 loses 1h -> 31*24 - 1 = 743h)
    const mar2026Ny = getLocalMonthRange("2026-03", ny);
    expect(mar2026Ny.dayCount).toBe(31);
    expect(mar2026Ny.start).toBe("2026-03-01T05:00:00.000Z");
    expect(mar2026Ny.end).toBe("2026-04-01T04:00:00.000Z");
    expect(mar2026Ny.durationMs).toBe((31 * 24 - 1) * 60 * 60_000);

    // Fall-back month in America/New_York (2026-11-01 gains 1h -> 30*24 + 1 = 721h)
    const nov2026Ny = getLocalMonthRange("2026-11", ny);
    expect(nov2026Ny.dayCount).toBe(30);
    expect(nov2026Ny.start).toBe("2026-11-01T04:00:00.000Z");
    expect(nov2026Ny.end).toBe("2026-12-01T05:00:00.000Z");
    expect(nov2026Ny.durationMs).toBe((30 * 24 + 1) * 60 * 60_000);

    // Europe/Amsterdam spring-forward (2026-03-29) and fall-back (2026-10-25)
    expect(getLocalMonthRange("2026-03", ams).durationMs).toBe((31 * 24 - 1) * 60 * 60_000);
    expect(getLocalMonthRange("2026-10", ams).durationMs).toBe((31 * 24 + 1) * 60 * 60_000);

    // Midnight DST transition in America/Havana (2026-03-08 00:00 jumps to 01:00)
    const mar2026Havana = getLocalMonthRange("2026-03", havana);
    expect(mar2026Havana.durationMs).toBe((31 * 24 - 1) * 60 * 60_000);

    // Quarters Q1-Q4 (leap Q1 has 91 days; non-leap Q1 has 90 days)
    const q1Leap = getLocalQuarterRange("2024-Q1", ny);
    expect(q1Leap.dayCount).toBe(91);
    expect(q1Leap.monthKeys).toEqual(["2024-01", "2024-02", "2024-03"]);
    expect(q1Leap.durationMs).toBe((91 * 24 - 1) * 60 * 60_000);

    const q1Std = getLocalQuarterRange("2026-03-09", ny);
    expect(q1Std.quarterKey).toBe("2026-Q1");
    expect(q1Std.dayCount).toBe(90);
    expect(q1Std.startDate).toBe("2026-01-01");
    expect(q1Std.endDate).toBe("2026-03-31");
    expect(q1Std.durationMs).toBe((90 * 24 - 1) * 60 * 60_000);

    const q4Std = getLocalQuarterRange("2026-Q4", ny);
    expect(q4Std.dayCount).toBe(92);
    expect(q4Std.durationMs).toBe((92 * 24 + 1) * 60 * 60_000);

    // Full years (366 leap vs 365 standard; spring-forward and fall-back cancel out over full year)
    const year2024 = getLocalYearRange("2024", ny);
    expect(year2024.isLeapYear).toBe(true);
    expect(year2024.dayCount).toBe(366);
    expect(year2024.durationMs).toBe(366 * 24 * 60 * 60_000);
    expect(year2024.monthKeys).toHaveLength(12);
    expect(year2024.quarterKeys).toEqual(["2024-Q1", "2024-Q2", "2024-Q3", "2024-Q4"]);

    const year2026 = getLocalYearRange("2026-07-04", ny);
    expect(year2026.yearKey).toBe("2026");
    expect(year2026.isLeapYear).toBe(false);
    expect(year2026.dayCount).toBe(365);
    expect(year2026.durationMs).toBe(365 * 24 * 60 * 60_000);

    // Verify exact parity with native Node 26 Temporal when available
    const temporal = getNativeTemporal();
    if (temporal !== null) {
      for (const tz of [ny, ams, havana, "UTC"]) {
        const m = getLocalMonthRange("2026-03", tz);
        expect(m.startMs).toBe(temporal.PlainDate.from("2026-03-01").toZonedDateTime(tz).epochMilliseconds);
        expect(m.endMs).toBe(temporal.PlainDate.from("2026-04-01").toZonedDateTime(tz).epochMilliseconds);
        const y = getLocalYearRange("2024", tz);
        expect(y.startMs).toBe(temporal.PlainDate.from("2024-01-01").toZonedDateTime(tz).epochMilliseconds);
        expect(y.endMs).toBe(temporal.PlainDate.from("2025-01-01").toZonedDateTime(tz).epochMilliseconds);
      }
    }
  });

  it("computes ISO week keys accurately across year boundaries and leap days", () => {
    expect(getIsoWeekKeyForDate("2025-12-29")).toBe("2026-W01");
    expect(getIsoWeekKeyForDate("2026-01-01")).toBe("2026-W01");
    expect(getIsoWeekKeyForDate("2026-12-31")).toBe("2026-W53");
    expect(getIsoWeekKeyForDate("2027-01-01")).toBe("2026-W53");
    expect(getIsoWeekKeyForDate("2024-02-29")).toBe("2024-W09");
    // Year-safe weekday arithmetic for years 0000-0099 (0099-03-01 is Sunday -> Monday is 0099-02-23)
    expect(getLocalWeekDates("0099-03-01")[0]).toBe("0099-02-23");
    // Safe query boundary years 0002 and 9998 compute exact 24h UTC day bounds
    expect(getLocalCustomRange("0002-01-01", "0002-01-01", "UTC").durationMs).toBe(86_400_000);
    expect(getLocalCustomRange("9998-12-31", "9998-12-31", "UTC").durationMs).toBe(86_400_000);
    // Skipped dateline date (Pacific/Apia skipped 2011-12-30) rejected cleanly before extraction
    expect(() => getLocalMonthRange("2011-12", "Pacific/Apia")).toThrow();
  });

  it("validates custom ranges up to 366 days independent of DST elapsed hours", () => {
    const singleDay = getLocalCustomRange("2026-03-08", "2026-03-08", "America/New_York");
    expect(singleDay.dayCount).toBe(1);
    expect(singleDay.durationMs).toBe(23 * 60 * 60_000);

    // 366 calendar days spanning a fall-back transition (366 * 24 + 1 hours!) must succeed
    const maxLeapSpan = getLocalCustomRange("2024-01-01", "2024-12-31", "America/New_York");
    expect(maxLeapSpan.dayCount).toBe(MAX_LONG_RANGE_DAYS);

    const crossYearFallBack = getLocalCustomRange("2026-03-09", "2027-03-09", "America/New_York");
    expect(crossYearFallBack.dayCount).toBe(366);
    expect(countInclusiveCalendarDays("2026-03-09", "2027-03-09")).toBe(366);

    // 367 days rejected
    expect(() =>
      getLocalCustomRange("2026-01-01", "2027-01-02", "America/New_York"),
    ).toThrow(/366/);

    // Inverted range rejected
    expect(() => getLocalCustomRange("2026-03-15", "2026-03-09", "UTC")).toThrow(/on or after/i);
  });

  it("steps months, quarters, and years with clean day-of-month clamping", () => {
    expect(addCalendarMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addCalendarMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addCalendarMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addCalendarMonths("2026-01-15", -1)).toBe("2025-12-15");

    expect(stepIsoMonthKey("2026-12", 1)).toBe("2027-01");
    expect(stepIsoMonthKey("2026-01", -1)).toBe("2025-12");
    expect(stepIsoQuarterKey("2026-Q4", 1)).toBe("2027-Q1");
    expect(stepIsoQuarterKey("2026-Q1", -1)).toBe("2025-Q4");
    expect(stepIsoYearKey("2026", 1)).toBe("2027");
    expect(stepIsoYearKey("2026", -1)).toBe("2025");
  });

  it("selects adaptive granularity and formats horizon labels cleanly", () => {
    expect(selectAdaptiveRollupGranularity(1)).toBe("day");
    expect(selectAdaptiveRollupGranularity(31)).toBe("day");
    expect(selectAdaptiveRollupGranularity(35)).toBe("day");
    expect(selectAdaptiveRollupGranularity(36)).toBe("week");
    expect(selectAdaptiveRollupGranularity(90)).toBe("week");
    expect(selectAdaptiveRollupGranularity(120)).toBe("week");
    expect(selectAdaptiveRollupGranularity(121)).toBe("month");
    expect(selectAdaptiveRollupGranularity(366)).toBe("month");

    expect(formatLocalMonthLabel("2026-03", "America/New_York")).toBe("March 2026");
    expect(formatLocalQuarterLabel("2026-Q2")).toBe("Q2 2026 (Apr – Jun)");
    expect(formatLocalYearLabel("2026-09-10")).toBe("2026");
    expect(formatLocalCustomRangeLabel("2026-03-01", "2026-03-31", "UTC")).toBe(
      "Mar 1 – Mar 31, 2026",
    );
    expect(formatLocalCustomRangeLabel("2025-12-15", "2026-01-15", "UTC")).toBe(
      "Dec 15, 2025 – Jan 15, 2026",
    );
  });
});
