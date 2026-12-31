import { describe, expect, it } from "vitest";
import {
  computeFocusAnalysis,
  dayRibbons,
  EMPTY_ORGANIZATION_FILTER,
  formatDurationMs,
  reviewSessions,
  reviewWeek,
  sliceWeeklyEditedTimeline,
  type ActiveObservedSpan,
  type EditedTimelineSpan,
  type ReportSourceInterval,
  type ReportCoverageSpan,
} from "../../src/domain/index.ts";
const date = "2026-03-09";
const start = Date.parse(`${date}T09:00:00Z`);
const iso = (ms: number) => new Date(start + ms).toISOString();
function bounds(from: number, to: number) {
  return {
    start: iso(from),
    end: iso(to),
    durationMs: to - from,
    continuesBefore: false,
    continuesAfter: false,
  };
}
function active(from: number, to: number, app = "Studio"): ActiveObservedSpan {
  return { ...bounds(from, to), kind: "active", app, sources: [] };
}
function unknown(from: number, to: number): EditedTimelineSpan {
  return {
    ...bounds(from, to),
    kind: "unknown",
    reason: "missing-window-data",
    sources: [],
    sourceEventIds: [],
  };
}
function interval(from: number, to: number, label: string, site = false): ReportSourceInterval {
  return {
    ...bounds(from, to),
    label,
    localDate: date,
    id: String(from),
    selectionKey: String(from),
    attributionKey: `${site ? "site" : "app"}:${label}`,
    attributionKind: site ? "site" : "app",
    viaApp: site ? "Browser" : null,
    projectId: null,
    categoryId: null,
    entryId: null,
    kind: "active",
  };
}
function report(intervals: ReportSourceInterval[], coverageSpans: ReportCoverageSpan[] = []) {
  const total = intervals.reduce((n, i) => n + i.durationMs, 0);
  return {
    intervals,
    coverageSpans,
    reportingTimeZone: "UTC",
    rangeStart: `${date}T00:00:00.000Z`,
    rangeEnd: "2026-03-10T00:00:00.000Z",
    categories: [],
    binMinutes: 60 as const,
    byDay: [
      {
        localDate: date,
        filteredActiveMs: total,
        totalActiveMs: total,
        shareRatio: 1,
        percent: 100,
        idleMs: 0,
        unknownMs: coverageSpans.reduce((n, s) => n + s.durationMs, 0),
        hiddenMs: 0,
      },
    ],
  };
}

describe("session review", () => {
  it("keeps exact active duration, separates breaks and never drops a member", () => {
    const spans: EditedTimelineSpan[] = [
      active(0, 10000),
      unknown(10000, 10001),
      active(10001, 21000, "Chat"),
      unknown(21000, 21002),
      active(21002, 24000),
      { kind: "idle", ...bounds(24000, 27000), sourceEventIds: [] },
      active(27000, 28000),
      active(28000, 208000, "Docs"),
    ];
    const groups = reviewSessions(spans, date, EMPTY_ORGANIZATION_FILTER);
    expect(groups.map((g) => g.members.length)).toEqual([3, 1, 1, 1, 1, 1]);
    expect(groups[0]?.totals).toMatchObject({ active: 20999, unknown: 1 });
    expect(groups.flatMap((g) => g.members.map((m) => m.span))).toEqual(spans);
    expect(formatDurationMs(1)).toBe("<1s");
    expect(formatDurationMs(59999)).toBe("1m");
  });
  it("keeps full capture identity and splits at midnight on a repeated-hour day", () => {
    const capture = {
      ...active(0, 14400000),
      start: "2026-11-01T03:30:00.000Z",
      end: "2026-11-01T07:30:00.000Z",
    };
    const week = sliceWeeklyEditedTimeline({
      anchorDate: "2026-11-01",
      reportingTimeZone: "America/New_York",
      observedSpans: [capture],
      editedSpans: [capture],
    });
    const result = reviewWeek(week, "edited", EMPTY_ORGANIZATION_FILTER);
    expect(result.cells.reduce((sum, cell) => sum + cell.totals.active, 0)).toBe(14400000);
    expect(result.cells.filter((cell) => cell.repeated)).toHaveLength(2);
    const members = result.cells.flatMap((cell) => cell.members);
    expect(new Set(members.map((m) => m.continuationGroupId)).size).toBe(1);
    expect(new Set(members.map((m) => m.selectionKey)).size).toBe(2);
  });
  it("does not grade an unclassified day or infer a distraction from lost browser attribution", () => {
    const data = report([
      interval(0, 600000, "reading.test", true),
      interval(600000, 600001, "Browser"),
      interval(600001, 1800000, "reading.test", true),
    ]);
    const unassigned = computeFocusAnalysis(data);
    expect(unassigned.overallFocusScore).toBeNull();
    expect(unassigned.longestFocusRun).toBeNull();
    expect(unassigned.deepFocusRuns).toHaveLength(0);
    expect(unassigned.daily[0]?.contextChangesPlot).toBeNull();
    expect(dayRibbons(data, "tool")[0]?.switches).toBe(0);
    const focus = computeFocusAnalysis({ ...data, settings: { contextBasis: "app-or-site" } });
    expect(focus.totalActiveMs).toBe(1800000);
    expect(focus.scoredActiveMs).toBe(1799999);
    expect(focus.longestFocusRun?.durationMs).toBe(1799999);
    expect(focus.totalDistractions).toBe(0);
  });
  it("distinguishes a new site, watcher seam, actual break and incomplete evidence", () => {
    const data = report([
      interval(0, 600000, "reading.test", true),
      interval(600000, 600001, "Browser"),
      interval(600001, 1800000, "writing.test", true),
    ]);
    expect(dayRibbons(data, "tool")[0]?.switches).toBe(1);
    const seam = { ...bounds(600000, 600001), kind: "unknown" as const, localDate: date };
    const next = report([interval(0, 600000, "Code"), interval(600001, 1800000, "Notes")], [seam]);
    expect(dayRibbons(next, "tool")[0]?.switches).toBe(1);
    expect(dayRibbons({ ...next, coverageSpans: [{ ...seam, kind: "idle" }] }, "tool")[0]?.switches).toBe(
      0,
    );
    expect(dayRibbons({ ...next, incompleteRanges: [seam] }, "tool")[0]?.switches).toBe(0);
    const focus = computeFocusAnalysis({ ...next, settings: { contextBasis: "app-or-site" } });
    expect(focus.totalUnknownMs).toBe(1);
    expect(focus.totalContextChanges).toBe(1);
    expect(
      computeFocusAnalysis({ ...next, incompleteRanges: [seam], settings: { contextBasis: "app-or-site" } })
        .transitions,
    ).toHaveLength(0);
  });
});
