import { describe, expect, it } from "vitest";
import {
  assembleLongRangeRollup,
  buildMonthCalendarModel,
  computeNiceDurationAxis,
  createDefaultGlobalCategories,
  getLocalDayRange,
  getLocalMonthRange,
  type DailyRollupFacts,
  type Project,
} from "../../src/domain/index.ts";

const NOW_ISO = "2026-03-01T00:00:00.000Z";
const PROJECTS: readonly Project[] = [
  { id: "proj-atlas", name: "Atlas", color: "teal", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
  { id: "proj-orbit", name: "Orbit", color: "indigo", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
];
const CATEGORIES = createDefaultGlobalCategories(NOW_ISO);

function buildMonthlyRollupFixture(
  monthKey: string,
  reportingTimeZone: string,
  activeByDate: Readonly<Record<string, readonly { readonly proj: string | null; readonly cat: string | null; readonly ms: number }[]>>,
  partialDates: ReadonlySet<string> = new Set(),
) {
  const bounds = getLocalMonthRange(monthKey, reportingTimeZone);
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
    const isPartial = partialDates.has(localDate);
    return {
      localDate,
      start: dayRange.start,
      end: dayRange.end,
      rangeDurationMs: dayRange.durationMs,
      watcherState: "ok",
      incompleteRanges: isPartial
        ? [
            {
              watcher: "window",
              bucketId: "b-win",
              start: dayRange.start,
              end: dayRange.end,
              reason: "request-budget-exceeded",
            },
          ]
        : [],
      webIncompleteRanges: [],
      observed: { idleMs: 0, unknownMs: isPartial ? 900_000 : 0, hiddenMs: 0, cells },
      edited: { idleMs: 0, unknownMs: isPartial ? 900_000 : 0, hiddenMs: 0, cells },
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

describe("pure Monthly view calendar & stacked breakdown model (#65)", () => {
  it("builds accurate 4-, 5-, and 6-row Monday-Sunday calendar grids across 28, 29, 30, and 31-day months", () => {
    // 2021-02: starts Monday, 28 days -> exact 4 week rows with 0 padding cells
    const feb2021 = buildMonthlyRollupFixture("2021-02", "UTC", {
      "2021-02-01": [{ proj: "proj-atlas", cat: "cat-development", ms: 7_200_000 }],
    });
    const model2021 = buildMonthCalendarModel({
      monthKey: "2021-02",
      colorBy: "category",
      byDay: feb2021.byDay,
      byWeek: feb2021.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(model2021.totalDays).toBe(28);
    expect(model2021.weeks).toHaveLength(4);
    expect(model2021.weeks.every((w) => w.cells.every((c) => c.inMonth))).toBe(true);

    // 2024-02: leap-year February (29 days, starts Thursday -> 5 rows, 3 leading + 3 trailing pads)
    const feb2024 = buildMonthlyRollupFixture("2024-02", "UTC", {
      "2024-02-29": [{ proj: "proj-orbit", cat: "cat-research", ms: 3_600_000 }],
    });
    const model2024 = buildMonthCalendarModel({
      monthKey: "2024-02",
      colorBy: "project",
      byDay: feb2024.byDay,
      byWeek: feb2024.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(model2024.totalDays).toBe(29);
    expect(model2024.weeks).toHaveLength(5);
    expect(model2024.weeks[0]?.cells.slice(0, 3).every((c) => !c.inMonth)).toBe(true);
    expect(model2024.weeks[0]?.cells[3]?.inMonth).toBe(true);
    expect(model2024.peakDay).toEqual({ localDate: "2024-02-29", filteredActiveMs: 3_600_000 });

    // 2026-04: 30 days
    const apr2026 = buildMonthlyRollupFixture("2026-04", "UTC", {});
    const modelApr = buildMonthCalendarModel({
      monthKey: "2026-04",
      colorBy: "category",
      byDay: apr2026.byDay,
      byWeek: apr2026.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(modelApr.totalDays).toBe(30);
    expect(modelApr.activeDayCount).toBe(0);
    expect(modelApr.averageActiveDayMs).toBeNull();
    expect(modelApr.peakDay).toBeNull();
    expect(modelApr.busiestWeek).toBeNull();

    // 2026-03: 31 days starting Sunday -> 6 Monday-Sunday rows
    const mar2026 = buildMonthlyRollupFixture(
      "2026-03",
      "America/New_York",
      {
        "2026-03-08": [{ proj: "proj-atlas", cat: "cat-development", ms: 3_600_000 }],
        "2026-03-09": [
          { proj: "proj-atlas", cat: "cat-development", ms: 7_200_000 },
          { proj: "proj-orbit", cat: "cat-meeting", ms: 1_800_000 },
          { proj: null, cat: null, ms: 900_000 },
        ],
      },
      new Set(["2026-03-10"]),
    );
    const modelMar = buildMonthCalendarModel({
      monthKey: "2026-03",
      colorBy: "category",
      byDay: mar2026.byDay,
      byWeek: mar2026.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(modelMar.totalDays).toBe(31);
    expect(modelMar.weeks).toHaveLength(6);
    expect(modelMar.weeks[0]?.cells.slice(0, 6).every((c) => !c.inMonth)).toBe(true);
    expect(modelMar.weeks[0]?.cells[6]?.inMonth).toBe(true);
    expect(modelMar.dstTransitionDays).toEqual([
      { localDate: "2026-03-08", hours: 23, kind: "spring-forward" },
    ]);
    expect(modelMar.days.find((d) => d.localDate === "2026-03-08")?.isDstShortDay).toBe(true);
    expect(modelMar.days.find((d) => d.localDate === "2026-03-10")?.coverageState).toBe("partial");
    expect(modelMar.peakDay).toEqual({ localDate: "2026-03-09", filteredActiveMs: 9_900_000 });
    expect(modelMar.averageActiveDayMs).toBe(Math.round((3_600_000 + 9_900_000) / 2));

    // Exact millisecond conservation across every day cell, week row, and legend!
    expect(modelMar.days.reduce((sum, d) => sum + d.filteredActiveMs, 0)).toBe(
      mar2026.totals.filteredActiveMs,
    );
    expect(modelMar.weeks.reduce((sum, w) => sum + w.filteredActiveMs, 0)).toBe(
      mar2026.totals.filteredActiveMs,
    );
    expect(modelMar.legend.reduce((sum, item) => sum + item.durationMs, 0)).toBe(
      mar2026.totals.filteredActiveMs,
    );
    for (const day of modelMar.days) {
      expect(day.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(day.filteredActiveMs);
      expect(day.projectSegments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(
        day.filteredActiveMs,
      );
    }
    for (const week of modelMar.weeks) {
      expect(week.segments.reduce((s, seg) => s + seg.durationMs, 0)).toBe(week.filteredActiveMs);
    }
    // Unassigned is always placed last in legend
    expect(modelMar.legend[modelMar.legend.length - 1]?.isUnassigned).toBe(true);
  });

  it("flags 25-hour fall-back DST day and computes clean duration axis ticks", () => {
    const nov2026 = buildMonthlyRollupFixture("2026-11", "America/New_York", {
      "2026-11-01": [{ proj: "proj-atlas", cat: "cat-study", ms: 5_400_000 }],
    });
    const modelNov = buildMonthCalendarModel({
      monthKey: "2026-11",
      colorBy: "project",
      byDay: nov2026.byDay,
      byWeek: nov2026.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(modelNov.dstTransitionDays).toEqual([
      { localDate: "2026-11-01", hours: 25, kind: "fall-back" },
    ]);
    expect(modelNov.days[0]?.isDstLongDay).toBe(true);
    expect(modelNov.days[0]?.dstHours).toBe(25);
    expect(modelNov.legend[0]).toMatchObject({ id: "proj-atlas", name: "Atlas", color: "teal" });

    // Half-hour DST transition (Australia/Lord_Howe: 24.5h fall-back on 2026-04-05)
    const lordHoweApr = buildMonthlyRollupFixture("2026-04", "Australia/Lord_Howe", {});
    const modelLordHowe = buildMonthCalendarModel({
      monthKey: "2026-04",
      colorBy: "category",
      byDay: lordHoweApr.byDay,
      byWeek: lordHoweApr.byWeek,
      categories: CATEGORIES,
      projects: PROJECTS,
    });
    expect(modelLordHowe.dstTransitionDays).toEqual([
      { localDate: "2026-04-05", hours: 24.5, kind: "fall-back" },
    ]);
    expect(modelLordHowe.days.find((d) => d.localDate === "2026-04-05")?.dstHours).toBe(24.5);

    expect(computeNiceDurationAxis(0)).toEqual({
      axisMaxMs: 7_200_000,
      ticksMs: [0, 3_600_000, 7_200_000],
    });
    expect(computeNiceDurationAxis(6.5 * 3_600_000)).toEqual({
      axisMaxMs: 8 * 3_600_000,
      ticksMs: [0, 4 * 3_600_000, 8 * 3_600_000],
    });
  });
});
