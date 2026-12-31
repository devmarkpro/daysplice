import { describe, expect, it } from "vitest";
import {
  assembleLongRangeRollup,
  buildQuarterViewModel,
  createDefaultGlobalCategories,
  getLocalDayRange,
  getLocalQuarterRange,
  type DailyRollupFacts,
  type Project,
} from "../../src/domain/index.ts";

const NOW_ISO = "2026-03-01T00:00:00.000Z";
const PROJECTS: readonly Project[] = [
  { id: "proj-atlas", name: "Atlas", color: "teal", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
  { id: "proj-orbit", name: "Orbit", color: "indigo", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
];
const CATEGORIES = createDefaultGlobalCategories(NOW_ISO);

function buildQuarterlyRollupFixture(
  quarterKey: string,
  reportingTimeZone: string,
  activeByDate: Readonly<Record<string, readonly { readonly proj: string | null; readonly cat: string | null; readonly ms: number }[]>>,
  unknownByDate: Readonly<Record<string, number>> = {},
) {
  const bounds = getLocalQuarterRange(quarterKey, reportingTimeZone);
  const dailyFacts: DailyRollupFacts[] = bounds.dates.map((localDate) => {
    const dayRange = getLocalDayRange(localDate, reportingTimeZone);
    const items = activeByDate[localDate] ?? [];
    const cells = items.map((item, idx) => ({
      entryKind: "active" as const,
      projectId: item.proj,
      categoryId: item.cat,
      attributionKind: "app" as const,
      attributionKey: `app:Tool-${String(idx + 1)}`,
      attributionLabel: `Tool-${String(idx + 1)}`,
      viaApps: [] as readonly string[],
      durationMs: item.ms,
    }));
    const unknownMs = unknownByDate[localDate] ?? 0;
    return {
      localDate,
      start: dayRange.start,
      end: dayRange.end,
      rangeDurationMs: dayRange.durationMs,
      watcherState: "ok",
      incompleteRanges: [],
      webIncompleteRanges: [],
      observed: { idleMs: 0, unknownMs, hiddenMs: 0, cells },
      edited: { idleMs: 0, unknownMs, hiddenMs: 0, cells },
    };
  });

  return assembleLongRangeRollup({
    basis: "edited",
    reportingTimeZone,
    bounds,
    dailyFacts,
    deviceWindowWatcher: "present",
    projects: PROJECTS,
    categories: CATEGORIES,
    filter: { projectId: null, categoryId: null },
  });
}

describe("pure Quarterly view 3-month comparison, weekly momentum, and allocation shift model (#66)", () => {
  it("computes leap-year Q1 (91d), standard DST Q1 (90d), exact conservation, MoM deltas, and allocation shifts", () => {
    // Leap-year Q1 2024 = 91 days
    const leapQ1 = buildQuarterlyRollupFixture("2024-Q1", "UTC", {
      "2024-02-29": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
    });
    const leapModel = buildQuarterViewModel({
      quarterKey: "2024-Q1",
      colorBy: "category",
      byDay: leapQ1.byDay,
      byWeek: leapQ1.byWeek,
      byMonth: leapQ1.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(leapModel.totalDays).toBe(91);
    expect(leapModel.months).toHaveLength(3);
    // Jan had 0 active -> Feb deltaFromPrevMonthPercent MUST be null (no zero-baseline %)
    expect(leapModel.months[1]?.deltaFromPrevMonthMs).toBe(3_600_000);
    expect(leapModel.months[1]?.deltaFromPrevMonthPercent).toBeNull();
    // M1 and M3 both 0 -> allocation shiftPoints MUST be null
    expect(leapModel.allocationShift[0]?.shiftPoints).toBeNull();

    // Standard 2026-Q1 (90 days, America/New_York 23h DST on 2026-03-08)
    const q1 = buildQuarterlyRollupFixture(
      "2026-Q1",
      "America/New_York",
      {
        "2026-01-12": [
          { proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }, // 50%
          { proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }, // 50%
        ],
        "2026-02-10": [
          { proj: "proj-atlas", cat: "cat-development", ms: 10_800_000 }, // +50% MoM total (10.8M vs 7.2M)
        ],
        "2026-03-10": [
          { proj: "proj-atlas", cat: "cat-development", ms: 14_400_000 }, // 80%
          { proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }, // 20%
        ],
      },
      { "2026-03-10": 900_000 },
    );

    const model = buildQuarterViewModel({
      quarterKey: "2026-Q1",
      colorBy: "category",
      byDay: q1.byDay,
      byWeek: q1.byWeek,
      byMonth: q1.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(model.totalDays).toBe(90);
    expect(model.dstTransitionDays).toEqual([
      { localDate: "2026-03-08", hours: 23, kind: "spring-forward" },
    ]);
    expect(model.busiestMonth).toEqual({ monthKey: "2026-03", filteredActiveMs: 18_000_000 });
    expect(model.months[1]?.deltaFromPrevMonthMs).toBe(3_600_000);
    expect(model.months[1]?.deltaFromPrevMonthPercent).toBe(50);
    expect(model.months[2]?.hasCoverageGap).toBe(true);
    expect(model.months[0]?.hasCoverageGap).toBe(false);

    // Allocation shift: Development went 50% (Jan) -> 80% (Mar) = +30 pp; Research went 50% -> 20% = -30 pp
    const devShift = model.allocationShift.find((r) => r.id === "cat-development");
    const resShift = model.allocationShift.find((r) => r.id === "cat-research");
    expect(devShift?.shiftPoints).toBe(30);
    expect(resShift?.shiftPoints).toBe(-30);

    // Exact millisecond conservation everywhere (including per-month, per-week, and per-month shift columns in both color modes)
    for (const colorMode of ["category", "project"] as const) {
      const m = buildQuarterViewModel({
        quarterKey: "2026-Q1",
        colorBy: colorMode,
        byDay: q1.byDay,
        byWeek: q1.byWeek,
        byMonth: q1.byMonth,
        categories: CATEGORIES,
        projects: PROJECTS,
      });
      expect(m.months.reduce((s, row) => s + row.filteredActiveMs, 0)).toBe(q1.totals.filteredActiveMs);
      expect(m.weeks.reduce((s, row) => s + row.filteredActiveMs, 0)).toBe(q1.totals.filteredActiveMs);
      expect(m.legend.reduce((s, row) => s + row.durationMs, 0)).toBe(q1.totals.filteredActiveMs);
      expect(m.allocationShift.reduce((s, row) => s + row.totalDurationMs, 0)).toBe(
        q1.totals.filteredActiveMs,
      );
      for (const month of m.months) {
        expect(month.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(month.filteredActiveMs);
      }
      for (const week of m.weeks) {
        expect(week.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(week.filteredActiveMs);
      }
      for (let monthIdx = 0; monthIdx < m.months.length; monthIdx += 1) {
        const colSum = m.allocationShift.reduce(
          (s, row) => s + (row.byMonth[monthIdx]?.durationMs ?? 0),
          0,
        );
        expect(colSum).toBe(m.months[monthIdx]?.filteredActiveMs);
      }
    }
  });

  it("handles 92-day fall-back DST Q4, half-hour Lord Howe DST, and empty quarters cleanly", () => {
    const q4 = buildQuarterlyRollupFixture("2026-Q4", "America/New_York", {});
    const emptyModel = buildQuarterViewModel({
      quarterKey: "2026-Q4",
      colorBy: "project",
      byDay: q4.byDay,
      byWeek: q4.byWeek,
      byMonth: q4.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(emptyModel.totalDays).toBe(92);
    expect(emptyModel.dstTransitionDays).toEqual([
      { localDate: "2026-11-01", hours: 25, kind: "fall-back" },
    ]);
    expect(emptyModel.averageActiveDayMs).toBeNull();
    expect(emptyModel.averageActiveWeekMs).toBeNull();
    expect(emptyModel.busiestMonth).toBeNull();
    expect(emptyModel.busiestWeek).toBeNull();

    const lhQ2 = buildQuarterlyRollupFixture("2026-Q2", "Australia/Lord_Howe", {});
    const lhModel = buildQuarterViewModel({
      quarterKey: "2026-Q2",
      colorBy: "category",
      byDay: lhQ2.byDay,
      byWeek: lhQ2.byWeek,
      byMonth: lhQ2.byMonth,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(lhModel.dstTransitionDays).toEqual([
      { localDate: "2026-04-05", hours: 24.5, kind: "fall-back" },
    ]);
  });
});
