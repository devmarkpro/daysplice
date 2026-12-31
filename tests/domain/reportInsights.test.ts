import { describe, expect, it } from "vitest";
import {
  buildHeatmapTimeSlots,
  comparePeriods,
  cumulativeTime,
  dayRibbons,
  focusRhythm,
  previousPeriod,
  periodContext,
  type ReportDailyRow,
  type ReportSourceInterval,
} from "../../src/domain/index.ts";

function day(localDate: string): ReportDailyRow {
  return {
    localDate,
    totalActiveMs: 0,
    filteredActiveMs: 0,
    percent: 0,
    shareRatio: 0,
    unknownMs: 0,
    idleMs: 0,
    hiddenMs: 0,
  };
}

const item: ReportSourceInterval = {
  kind: "active",
  entryId: null,
  label: "Studio",
  id: "one",
  selectionKey: "one",
  attributionKey: "app:Studio",
  attributionKind: "app",
  viaApp: null,
  projectId: null,
  categoryId: null,
  localDate: "2026-11-01",
  start: "2026-11-01T05:00:00.000Z",
  end: "2026-11-01T06:00:00.000Z",
  durationMs: 3600000,
};

describe("report insights", () => {
  it("places repeated 01:00s separately, retaining idle and unknown without filling the gap", () => {
    const second = { ...item, start: item.end, end: "2026-11-01T07:00:00.000Z", id: "two" };
    const [row, spring] = dayRibbons({
      reportingTimeZone: "America/New_York",
      byDay: [day(item.localDate), day("2026-03-08")],
      intervals: [
        second,
        item,
        {
          ...item,
          id: "spring",
          localDate: "2026-03-08",
          start: "2026-03-08T06:00:00.000Z",
          end: "2026-03-08T07:00:00.000Z",
        },
      ],
      coverageSpans: [
        { ...item, kind: "unknown", start: "2026-11-01T08:00:00.000Z", end: "2026-11-01T09:00:00.000Z" },
        { ...item, kind: "idle", start: second.end, end: "2026-11-01T08:00:00.000Z" },
      ],
    });
    expect(row?.hours).toBe(25);
    expect(spring?.hours).toBe(23);
    expect(spring?.segments[0]).toMatchObject({ from: 1 / 23, width: 1 / 23 });
    expect(row?.segments.map((segment) => segment.width)).toEqual(Array(4).fill(1 / 25));
    expect(row?.segments.map((segment) => [segment.from, segment.span.kind])).toEqual([
      [1 / 25, "active"],
      [2 / 25, "active"],
      [3 / 25, "idle"],
      [4 / 25, "unknown"],
    ]);
  });

  it("counts adjacent switches only between known groups on the chosen key", () => {
    const first = { ...item, categoryId: "design" };
    const next = {
      ...item,
      id: "two",
      start: item.end,
      end: "2026-11-01T07:00:00.000Z",
      categoryId: "research",
    };
    const report = {
      reportingTimeZone: "America/New_York",
      byDay: [day(item.localDate)],
      intervals: [first, next],
    };
    expect(dayRibbons(report)[0]?.switches).toBe(1);
    expect(dayRibbons(report, "tool")[0]?.switches).toBe(0);
    expect(dayRibbons({ ...report, intervals: [item, next] })[0]?.switches).toBe(0);
    expect(
      dayRibbons({
        ...report,
        intervals: [first, { ...next, start: "2026-11-01T06:15:00.000Z", durationMs: 2700000 }],
      })[0]?.switches,
    ).toBe(0);
  });

  it("keeps actual zero scores and excludes nulls without bridging gaps", () => {
    const bins = focusRhythm(
      buildHeatmapTimeSlots(60),
      [0, 40, 100, null].map((focusScore, index) => ({
        focusScore,
        slotIndex: 9,
        localDate: `2026-03-0${index + 1}`,
        intervalIds: [String(index)],
      })),
      "2026-03-01",
    );
    expect(bins[9]).toMatchObject({
      count: 3,
      lower: 20,
      median: 40,
      upper: 70,
      selected: 0,
      intervalIds: new Set(["0", "1", "2"]),
    });
    expect(bins[10]).toMatchObject({ count: 0, median: null, selected: null });
  });

  it("only flags evidence-free dates, not filtered, hidden, idle or unknown time", () => {
    const context = periodContext([
      day("2026-03-09"),
      { ...day("2026-03-10"), totalActiveMs: 1 },
      { ...day("2026-03-11"), hiddenMs: 1 },
      { ...day("2026-03-12"), unknownMs: 1 },
      { ...day("2026-03-13"), idleMs: 1 },
    ]);
    expect(context.missingDates).toEqual(["2026-03-09"]);
  });

  it("uses equal local dates, respecting the 336-hour cap across clock changes", () => {
    const prior = previousPeriod("2026-03-09", 7, "studio", "America/New_York");
    expect(prior).toMatchObject({
      start: "2026-03-02",
      end: "2026-03-08",
      range: {
        ok: true,
        query: {
          start: "2026-03-02T05:00:00.000Z",
          end: "2026-03-09T04:00:00.000Z",
        },
      },
    });
    expect(previousPeriod("2026-11-09", 14, "studio", "America/New_York").range.ok).toBe(false);
    expect(previousPeriod("2024-03-01", 1, "studio", "UTC").start).toBe("2024-02-29");
  });

  it("compares exact milliseconds and includes disappeared projects without dividing by zero", () => {
    const project = (id: string, durationMs: number) => ({
      projectId: id,
      filterValue: id,
      name: id,
      durationMs,
      shareRatio: 1,
      percent: 100,
      archived: false,
      spanCount: 1,
      color: "teal" as const,
    });
    const rows = comparePeriods(
      { byProject: [project("a", 60100), project("b", 31000)], byCategory: [] },
      { byProject: [project("a", 60000), project("c", 25000)], byCategory: [] },
      "project",
    );
    expect(rows.map(({ id, delta, percent }) => [id, delta, percent])).toEqual([
      ["b", 31000, null],
      ["c", -25000, -100],
      ["a", 100, 1 / 6],
    ]);
    expect(
      cumulativeTime({ byDay: [day(item.localDate), day("2026-11-02")], intervals: [item] }, () => true),
    ).toEqual([3600000, 3600000]);
  });
});
