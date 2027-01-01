import { describe, expect, it } from "vitest";
import {
  computeActivityReport,
  computeFocusAnalysis,
  dayRibbons,
  EMPTY_ORGANIZATION_FILTER,
  formatDurationMs,
  reconstructObservedTimeline,
  reconstructEditedTimeline,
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

function focusAcrossBoundary(hour: string, gap: "unknown" | "browser", durationMs: number) {
  const boundary = Date.parse(`2026-03-10T${hour}:00:00Z`);
  const at = (offset: number) => new Date(boundary + offset).toISOString();
  const deviceId = "work-mac";
  const start = at(-601000);
  const end = at(601000);
  const left = at(-durationMs / 2);
  const right = at(durationMs / 2);
  const window = { deviceId, bucketId: "w", title: "Work" };
  const web = {
    deviceId,
    bucketId: "web",
    browserFamily: "chrome" as const,
    incognito: false,
    url: "https://docs.example.test",
  };
  const observed = reconstructObservedTimeline({
    query: { kind: "half-open-range", deviceId, start, end, reportingTimeZone: "UTC" },
    idleEvents: [{ deviceId, bucketId: "idle", eventId: "1", start, end, status: "not-afk" }],
    windowEvents:
      gap === "browser"
        ? [{ ...window, eventId: "1", app: "Google Chrome", start, end }]
        : [
            { ...window, eventId: "1", app: "Studio", start, end: left },
            { ...window, eventId: "2", app: "Docs", start: right, end },
          ],
    webEvents:
      gap === "browser"
        ? [
            { ...web, eventId: "1", start, end: left },
            { ...web, eventId: "2", start: right, end },
          ]
        : [],
  });
  const edited = reconstructEditedTimeline({
    deviceId,
    observed,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
  });
  const input = {
    rangeStart: start,
    rangeEnd: end,
    rangeDurationMs: observed.rangeDurationMs,
    reportingTimeZone: "UTC",
    categories: [],
    projects: [],
  };
  const data = computeActivityReport({
    ...input,
    basis: "observed",
    observed,
    edited,
    filter: EMPTY_ORGANIZATION_FILTER,
  });
  return computeFocusAnalysis({
    ...input,
    ...data,
    binMinutes: 60,
    settings: { contextBasis: "app-or-site" },
  });
}

describe("session review", () => {
  it.each(["12", "00"])("keeps a two-millisecond Unknown barrier at %s:00", (hour) => {
    const focus = focusAcrossBoundary(hour, "unknown", 2);
    expect(focus.totalUnknownMs).toBe(2);
    expect(focus.totalContextChanges).toBe(0);
  });
  it.each(["12", "00"])("checks the entire browser fallback at %s:00", (hour) => {
    const focus = focusAcrossBoundary(hour, "browser", 2000);
    expect(focus.totalActiveMs).toBe(1202000);
    expect(focus.scoredActiveMs).toBe(1202000);
    expect(focusAcrossBoundary(hour, "browser", 1000).scoredActiveMs).toBe(1201000);
  });
  it.each([
    { count: 2, duration: 800, scoredBrowserMs: 1600, switches: 2 },
    { count: 3, duration: 250, scoredBrowserMs: 0, switches: 0 },
  ])(
    "checks the cutoff once across $count browser slices separated by seams",
    ({ count, duration, scoredBrowserMs, switches }) => {
      const slices = Array.from({ length: count }, (_, i) => {
        const from = 600000 + i * (duration + 1);
        return interval(from, from + duration, "Browser");
      });
      const gaps = slices.slice(1).map((slice) => {
        const end = Date.parse(slice.start) - start;
        return { ...bounds(end - 1, end), kind: "unknown" as const, localDate: date };
      });
      const resume = 600000 + count * (duration + 1) - 1;
      const data = report(
        [
          interval(0, 600000, "docs.test", true),
          ...slices,
          interval(resume, resume + 600000, "docs.test", true),
        ],
        gaps,
      );
      const focus = computeFocusAnalysis({ ...data, settings: { contextBasis: "app-or-site" } });
      expect(focus.scoredActiveMs).toBe(1200000 + scoredBrowserMs);
      expect(focus.totalUnknownMs).toBe(count - 1);
      expect(dayRibbons(data, "tool")[0]?.switches).toBe(switches);
    },
  );
  it("detects sustained work across short captures without counting seams as active", () => {
    const spans = Array.from({ length: 40 }, (_, index) => {
      const from = index * 30001;
      return [
        active(from, from + 30000, index < 20 ? "Studio" : "Docs"),
        unknown(from + 30000, from + 30001),
      ];
    }).flat();
    const groups = reviewSessions(spans, date, EMPTY_ORGANIZATION_FILTER);
    expect(groups.map((group) => group.totals.active)).toEqual([600000, 600000]);
    expect(groups.flatMap((group) => group.members.map((member) => member.span))).toEqual(spans);
  });
  it("keeps a leading glance with sustained work and counts short idle detours correctly", () => {
    const groups = reviewSessions(
      [active(0, 15000, "Chat"), active(15000, 1515000)],
      date,
      EMPTY_ORGANIZATION_FILTER,
    );
    expect.soft(groups).toHaveLength(1);
    const intervals = [
      { ...interval(0, 1200000, "Studio"), categoryId: "dev" },
      interval(1230001, 1230501, "Browser"),
      { ...interval(1230501, 2430501, "research.test", true), categoryId: "research" },
    ];
    const data = report(intervals, [
      { ...bounds(1200000, 1200001), kind: "unknown", localDate: date },
      { ...bounds(1200001, 1230001), kind: "idle", localDate: date },
    ]);
    expect(computeFocusAnalysis(data).totalContextChanges).toBe(1);
  });
  it("labels the rated share and does not grade unclassified bins", () => {
    const focus = computeFocusAnalysis(
      report([{ ...interval(0, 20000, "Editor"), categoryId: "dev" }, interval(20000, 1200000, "Chat")]),
    );
    expect(focus.summaries[0]?.text).toContain("20s scored");
    expect(focus.scoredActiveMs).toBe(20000);
  });
  it("ranks categories independently from tools and counts only matched time", () => {
    const spans = [
      { ...active(0, 10000), categoryId: "Research" },
      { ...active(10000, 150000), categoryId: "Meeting" },
    ];
    const [group] = reviewSessions(spans, date, { projectId: null, categoryId: "Meeting" });
    expect(group?.categories.map((c) => c.ms)).toEqual([140000, 10000]);
    expect(group?.tools.map((c) => c.ms)).toEqual([150000]);
    expect(group?.totals.matching).toBe(140000);
  });
  it("keeps exact active duration, separates breaks and never drops a member", () => {
    const spans: EditedTimelineSpan[] = [
      active(0, 10000),
      unknown(10000, 10001),
      active(10001, 21000, "Chat"),
      unknown(21000, 21002),
      active(21002, 24000),
      { kind: "idle", ...bounds(24000, 27000), sourceEventIds: [] },
      active(27000, 207000),
      active(207000, 387000, "Docs"),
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

    // Bulk-assigning project + category across a session containing 1ms bare-browser flickers
    // must keep browser fallbacks suppressed so Focus scores stay accurate (#88).
    const assignedSession = report([
      { ...interval(0, 600000, "reading.test", true), projectId: "proj-atlas", categoryId: "cat-development" },
      { ...interval(600000, 600001, "Browser"), projectId: "proj-atlas", categoryId: "cat-development" },
      { ...interval(600001, 1800000, "reading.test", true), projectId: "proj-atlas", categoryId: "cat-development" },
    ]);
    const assignedFocus = computeFocusAnalysis({
      ...assignedSession,
      settings: { contextBasis: "app-or-site" },
    });
    expect(assignedFocus.totalContextChanges).toBe(0);
    expect(assignedFocus.totalDistractions).toBe(0);
    expect(assignedFocus.longestFocusRun?.durationMs).toBe(1799999);
    expect(dayRibbons(assignedSession, "tool")[0]?.switches).toBe(0);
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
    expect(focus.scoredActiveMs).toBe(1799999);
    const gap = report(
      [interval(0, 600000, "Code"), interval(600002, 1800000, "Notes")],
      [{ ...bounds(600000, 600002), kind: "unknown", localDate: date }],
    );
    expect(dayRibbons(gap, "tool")[0]?.switches).toBe(0);
    expect(
      computeFocusAnalysis({ ...gap, settings: { contextBasis: "app-or-site" } }).transitions,
    ).toHaveLength(0);
    expect(focus.totalContextChanges).toBe(1);
    expect(
      computeFocusAnalysis({ ...next, incompleteRanges: [seam], settings: { contextBasis: "app-or-site" } })
        .transitions,
    ).toHaveLength(0);
  });
});
