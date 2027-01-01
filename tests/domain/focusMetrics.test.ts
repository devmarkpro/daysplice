import { describe, expect, it } from "vitest";
import {
  computeActivityReport,
  computeCategoryHeatmap,
  computeFocusAnalysis,
  createDefaultGlobalCategories,
  DEFAULT_FOCUS_METRIC_SETTINGS,
  FOCUS_COUNTING_EXAMPLES,
  getLocalWeekRange,
  hasMissingCoverage,
  normalizeFocusMetricSettings,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type AssignmentRuleDraftInput,
  type FocusMetricSettings,
  type HeatmapBinMinutes,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedWindowEventInput,
  type Project,
} from "../../src/domain/index.ts";
import {
  afkEvt,
  loadDenseWeekWorkstationAlpha,
  STANDARD_TEST_CATEGORY_RULES,
  winEvt,
} from "../helpers/reportFixtures.ts";

const categories = createDefaultGlobalCategories();
const projects: Project[] = [
  {
    id: "proj-atlas",
    name: "Atlas",
    color: "teal",
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
  {
    id: "proj-orbit",
    name: "Orbit",
    color: "indigo",
    archivedAt: null,
    createdAt: "2026-03-09T00:00:00.000Z",
    updatedAt: "2026-03-09T00:00:00.000Z",
  },
];

function runFocusCase(input: {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly rules?: readonly AssignmentRuleDraftInput[];
  readonly binMinutes?: HeatmapBinMinutes;
  readonly settings?: Partial<FocusMetricSettings>;
  readonly omitCoverageSpans?: boolean;
}) {
  const observed = reconstructObservedTimeline({
    query: input.query,
    windowEvents: input.windowEvents,
    idleEvents: input.idleEvents,
    ...(input.rules !== undefined ? { rules: input.rules } : {}),
  });
  const edited = reconstructEditedTimeline({
    deviceId: input.query.deviceId,
    observed,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
  });
  const report = computeActivityReport({
    basis: "edited",
    reportingTimeZone: input.query.reportingTimeZone,
    rangeStart: observed.rangeStart,
    rangeEnd: observed.rangeEnd,
    rangeDurationMs: observed.rangeDurationMs,
    observed,
    edited,
    projects,
    categories,
    filter: { projectId: null, categoryId: null },
  });
  const focus = computeFocusAnalysis({
    reportingTimeZone: report.reportingTimeZone,
    rangeStart: report.range.start,
    rangeEnd: report.range.end,
    byDay: report.byDay,
    intervals: report.intervals,
    ...(input.omitCoverageSpans === true ? {} : { coverageSpans: report.coverageSpans }),
    categories,
    projects,
    binMinutes: input.binMinutes ?? 60,
    ...(input.settings !== undefined ? { settings: input.settings } : {}),
  });
  return { report, focus };
}

const utcMar9: ObservedTimelineQuery = {
  kind: "local-day",
  deviceId: "work-mac",
  localDate: "2026-03-09",
  reportingTimeZone: "UTC",
};

describe("domain focus, distractions, and context changes (#19)", () => {
  it("normalizes user-defined labels, thresholds, NaN/negative values, and prototype-safe categoryRoles", () => {
    expect(FOCUS_COUNTING_EXAMPLES.length).toBeGreaterThanOrEqual(5);
    const normalized = normalizeFocusMetricSettings({
      briefSwitchMaxMinutes: Number.NaN,
      idleBreakMinMinutes: -5,
      focusRunMinMinutes: 500,
      contextBasis: "category-and-project",
      bandLabels: { low: "  Scattered  ", mid: "   ", high: "Deep flow" },
      categoryRoles: { "cat-meeting": "distraction", "cat-development": "focus" },
    });
    expect(normalized.briefSwitchMaxMinutes).toBe(DEFAULT_FOCUS_METRIC_SETTINGS.briefSwitchMaxMinutes);
    expect(normalized.idleBreakMinMinutes).toBe(1);
    expect(normalized.focusRunMinMinutes).toBe(120);
    expect(normalized.contextBasis).toBe("category-and-project");
    expect(normalized.bandLabels).toEqual({
      low: "Scattered",
      mid: DEFAULT_FOCUS_METRIC_SETTINGS.bandLabels.mid,
      high: "Deep flow",
    });

    const { focus: protoSafe } = runFocusCase({
      query: utcMar9,
      windowEvents: [winEvt("p1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:30:00.000Z", "Code Studio")],
      idleEvents: [afkEvt("pa1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:30:00.000Z")],
      rules: [
        { id: "r-proto", name: "Proto", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "constructor" },
      ],
    });
    expect(protoSafe.runs[0]?.role).toBe("neutral");
  });

  it("separates same-context switches (0), brief detours, brief returns to anchor (0), session-start brief detours, sustained changes, user-labeled distractions, and idle/unknown gaps", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("w1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
        winEvt("w2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z", "Terminal"),
        winEvt("w3", "2026-03-09T09:30:00.000Z", "2026-03-09T09:31:00.000Z", "Video Call"),
        winEvt("w4", "2026-03-09T09:31:00.000Z", "2026-03-09T09:32:00.000Z", "Code Studio"),
        winEvt("w5", "2026-03-09T09:32:00.000Z", "2026-03-09T09:33:00.000Z", "Video Call"),
        winEvt("w6", "2026-03-09T09:33:00.000Z", "2026-03-09T09:51:00.000Z", "Code Studio"),
        winEvt("w7", "2026-03-09T09:51:00.000Z", "2026-03-09T10:15:00.000Z", "Docs Reader"),
        winEvt("w8", "2026-03-09T10:25:00.000Z", "2026-03-09T10:45:00.000Z", "Video Call"),
        winEvt("w9", "2026-03-09T10:45:00.000Z", "2026-03-09T10:55:00.000Z", "Notebook"),
        winEvt("w10", "2026-03-09T10:55:00.000Z", "2026-03-09T11:20:00.000Z", "Code Studio"),
      ],
      idleEvents: [
        afkEvt("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:15:00.000Z"),
        afkEvt("a2", "2026-03-09T10:15:00.000Z", "2026-03-09T10:25:00.000Z", "afk"),
        afkEvt("a3", "2026-03-09T10:25:00.000Z", "2026-03-09T10:45:00.000Z"),
        afkEvt("a4", "2026-03-09T10:55:00.000Z", "2026-03-09T11:20:00.000Z"),
      ],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });

    expect(focus.sameContextSwitchCount).toBe(1);
    expect(focus.totalDistractions).toBe(2);
    expect(focus.totalContextChanges).toBe(1);
    expect(focus.transitions[0]?.reason).toBe("brief-detour");
    expect(focus.transitions[1]?.reason).toBe("brief-detour");
    expect(focus.transitions[2]?.reason).toBe("sustained-change");
    expect(focus.cells.find((c) => c.cellKey === "2026-03-09:10")?.unknownMs).toBe(10 * 60_000);
    expect(focus.daily[0]?.observationState).toBe("partial");

    // Session starting with a brief run (Dev 1m -> Meeting 1m -> Dev 30m) = 1 distraction, 0 context changes
    const { focus: briefStart } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("bs1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:01:00.000Z", "Code Studio"),
        winEvt("bs2", "2026-03-09T09:01:00.000Z", "2026-03-09T09:02:00.000Z", "Video Call"),
        winEvt("bs3", "2026-03-09T09:02:00.000Z", "2026-03-09T09:32:00.000Z", "Code Studio"),
      ],
      idleEvents: [afkEvt("bsa1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:32:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(briefStart.totalDistractions).toBe(1);
    expect(briefStart.totalContextChanges).toBe(0);

    // User-labeled distraction followed by a different sustained context = 1 distraction + 1 context change
    const { focus: distToNew } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("dn1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
        winEvt("dn2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z", "Video Call"),
        winEvt("dn3", "2026-03-09T09:30:00.000Z", "2026-03-09T09:50:00.000Z", "Docs Reader"),
      ],
      idleEvents: [afkEvt("dna1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:50:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
      settings: { categoryRoles: { "cat-meeting": "distraction" } },
    });
    expect(distToNew.totalDistractions).toBe(1);
    expect(distToNew.transitions[0]?.reason).toBe("distraction-category");
    expect(distToNew.totalContextChanges).toBe(1);
    expect(distToNew.transitions[1]?.fromContextLabel).toBe("Development");
    expect(distToNew.transitions[1]?.toContextLabel).toBe("Research");
  });

  it("never infers transitions from uncategorized app switches by default, supports category-and-project and app-or-site modes, and ignores range-end truncated brief runs", () => {
    const uncatEvents = [
      winEvt("u1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
      winEvt("u2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:22:00.000Z", "Team Chat"),
      winEvt("u3", "2026-03-09T09:22:00.000Z", "2026-03-09T09:42:00.000Z", "Docs Reader"),
      winEvt("u4", "2026-03-09T23:59:00.000Z", "2026-03-10T00:00:00.000Z", "Terminal"),
    ];
    const uncatIdle = [
      afkEvt("ua1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:42:00.000Z"),
      afkEvt("ua2", "2026-03-09T23:59:00.000Z", "2026-03-10T00:00:00.000Z"),
    ];

    const { focus: defaultCat } = runFocusCase({ query: utcMar9, windowEvents: uncatEvents, idleEvents: uncatIdle });
    expect(defaultCat.hasUnassignedActiveTime).toBe(true);
    expect(defaultCat.totalContextChanges).toBe(0);
    expect(defaultCat.totalDistractions).toBe(0);

    const { focus: toolMode } = runFocusCase({
      query: utcMar9,
      windowEvents: uncatEvents,
      idleEvents: uncatIdle,
      settings: { contextBasis: "app-or-site" },
    });
    expect(toolMode.totalDistractions).toBe(1);
    expect(toolMode.transitions[0]?.reason).toBe("brief-switch");
    expect(toolMode.totalContextChanges).toBe(1);

    const projRules: AssignmentRuleDraftInput[] = [
      { id: "rp1", name: "Atlas Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: "proj-atlas", categoryId: "cat-development" },
      { id: "rp2", name: "Orbit Dev", enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Terminal" }], projectId: "proj-orbit", categoryId: "cat-development" },
    ];
    const projWin = [
      winEvt("pw1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
      winEvt("pw2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:40:00.000Z", "Terminal"),
    ];
    const projIdle = [afkEvt("pa1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:40:00.000Z")];

    expect(runFocusCase({ query: utcMar9, windowEvents: projWin, idleEvents: projIdle, rules: projRules, settings: { contextBasis: "category" } }).focus.totalContextChanges).toBe(0);
    const { focus: catAndProj } = runFocusCase({ query: utcMar9, windowEvents: projWin, idleEvents: projIdle, rules: projRules, settings: { contextBasis: "category-and-project" } });
    expect(catAndProj.totalContextChanges).toBe(1);
    expect(catAndProj.transitions[0]?.fromContextLabel).toBe("Development · Atlas");
    expect(catAndProj.transitions[0]?.toContextLabel).toBe("Development · Orbit");
  });

  it("handles empty days, missing-observation days (null plot), absent coverageSpans, and midnight crossings", () => {
    const { focus } = runFocusCase({
      query: { kind: "half-open-range", deviceId: "work-mac", start: "2026-03-09T00:00:00.000Z", end: "2026-03-13T00:00:00.000Z", reportingTimeZone: "UTC" },
      windowEvents: [
        winEvt("m1", "2026-03-09T23:30:00.000Z", "2026-03-10T00:30:00.000Z", "Code Studio"),
        winEvt("m2", "2026-03-12T10:00:00.000Z", "2026-03-12T10:30:00.000Z", "Terminal"),
      ],
      idleEvents: [afkEvt("ma1", "2026-03-09T23:30:00.000Z", "2026-03-10T00:30:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });

    expect(focus.totalContextChanges).toBe(0);
    expect(focus.longestFocusRun?.durationMs).toBe(60 * 60_000);
    expect(focus.daily[2]?.observationState).toBe("empty");
    expect(focus.daily[2]?.contextChangesPlot).toBe(0);
    expect(focus.daily[3]?.observationState).toBe("missing");
    expect(focus.daily[3]?.contextChangesPlot).toBeNull();

    const { focus: withoutCov } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-12", reportingTimeZone: "UTC" },
      windowEvents: [winEvt("wc1", "2026-03-12T10:00:00.000Z", "2026-03-12T10:30:00.000Z", "Terminal")],
      idleEvents: [],
      omitCoverageSpans: true,
    });
    expect(withoutCov.daily[0]?.observationState).toBe("missing");
    expect(withoutCov.daily[0]?.contextChangesPlot).toBeNull();
  });

  it("conserves reference-week totals and per-cell counts across 60m, 30m, 23h/25h DST, and 30m Australia/Lord_Howe DST", () => {
    const { dataset, device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);

    const { report, focus: f60 } = runFocusCase({
      query: { kind: "half-open-range", deviceId: device.deviceId, start: week.start, end: week.end, reportingTimeZone: dataset.reportingTimeZone },
      windowEvents,
      idleEvents,
      rules: STANDARD_TEST_CATEGORY_RULES,
      binMinutes: 60,
    });
    expect(f60.totalActiveMs).toBe(report.totals.filteredActiveMs);
    expect(f60.daily.reduce((acc, d) => acc + d.contextChanges, 0)).toBe(f60.totalContextChanges);

    const f30 = computeFocusAnalysis({
      reportingTimeZone: report.reportingTimeZone,
      rangeStart: report.range.start,
      rangeEnd: report.range.end,
      byDay: report.byDay,
      intervals: report.intervals,
      coverageSpans: report.coverageSpans,
      categories,
      binMinutes: 30,
    });
    expect(f30.cells.reduce((acc, c) => acc + c.activeMs, 0)).toBe(f60.totalActiveMs);
    expect(f30.cells.reduce((acc, c) => acc + c.contextChanges, 0)).toBe(f30.totalContextChanges);

    const { focus: springDst } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-08", reportingTimeZone: "America/New_York" },
      windowEvents: [winEvt("sp1", "2026-03-08T06:30:00.000Z", "2026-03-08T07:30:00.000Z", "Code Studio")],
      idleEvents: [afkEvt("spa1", "2026-03-08T06:30:00.000Z", "2026-03-08T07:30:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(springDst.cells.find((c) => c.slotIndex === 2)?.dstSkipped).toBe(true);

    const { focus: fallDst } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-11-01", reportingTimeZone: "America/New_York" },
      windowEvents: [
        winEvt("fd1", "2026-11-01T05:00:00.000Z", "2026-11-01T05:45:00.000Z", "Code Studio"),
        winEvt("fd2", "2026-11-01T05:45:00.000Z", "2026-11-01T06:30:00.000Z", "Video Call"),
      ],
      idleEvents: [afkEvt("fda1", "2026-11-01T05:00:00.000Z", "2026-11-01T06:30:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(fallDst.cells.find((c) => c.slotIndex === 1)?.dstRepeated).toBe(true);
    expect(fallDst.cells.find((c) => c.slotIndex === 1)?.contextChanges).toBe(1);

    const { focus: lh30 } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-10-04", reportingTimeZone: "Australia/Lord_Howe" },
      windowEvents: [winEvt("lh1", "2026-10-03T22:30:00.000Z", "2026-10-03T23:00:00.000Z", "Code Studio")],
      idleEvents: [afkEvt("lha1", "2026-10-03T22:30:00.000Z", "2026-10-03T23:00:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
      binMinutes: 30,
    });
    expect(lh30.cells.find((c) => c.slotIndex === 4)?.dstSkipped).toBe(true);
    expect(lh30.cells.find((c) => c.slotIndex === 19)?.focusScore).toBe(100);
  });
});

describe("pass-through visits in focus analysis (#144)", () => {
  const linkedDay = (windowEvents: readonly ObservedWindowEventInput[], settings?: Partial<FocusMetricSettings>) =>
    runFocusCase({
      query: utcMar9,
      windowEvents,
      idleEvents: [afkEvt("pt-active", "2026-03-09T09:00:00.000Z", "2026-03-09T11:00:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
      ...(settings !== undefined ? { settings } : {}),
    }).focus;

  it("defaults to the one-second flicker limit and clamps the threshold to 0-10 seconds", () => {
    expect(DEFAULT_FOCUS_METRIC_SETTINGS.passThroughMaxSeconds).toBe(1);
    expect(normalizeFocusMetricSettings({ passThroughMaxSeconds: -3 }).passThroughMaxSeconds).toBe(0);
    expect(normalizeFocusMetricSettings({ passThroughMaxSeconds: 50 }).passThroughMaxSeconds).toBe(10);
    expect(normalizeFocusMetricSettings({ passThroughMaxSeconds: Number.NaN }).passThroughMaxSeconds).toBe(1);
    expect(FOCUS_COUNTING_EXAMPLES.find((example) => example.id === "pass-through")).toMatchObject({ contextChanges: 0, distractions: 0 });
  });

  it("counts one context change and no distraction for flicker between two contexts", () => {
    const events = [
      winEvt("ft1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio"),
      winEvt("ft2", "2026-03-09T09:10:00.000Z", "2026-03-09T09:10:00.500Z", "Video Call"),
      winEvt("ft3", "2026-03-09T09:10:00.500Z", "2026-03-09T09:20:00.000Z", "Docs Reader"),
    ];
    const focus = linkedDay(events);
    expect(focus.totalDistractions).toBe(0);
    expect(focus.totalContextChanges).toBe(1);
    expect(focus.transitions[0]).toMatchObject({ fromContextLabel: "Development", toContextLabel: "Research" });

    const off = linkedDay(events, { passThroughMaxSeconds: 0 });
    expect(off.totalDistractions).toBe(1);
    expect(off.scoredActiveMs).toBe(focus.scoredActiveMs);
  });

  it("keeps a run whole when flicker returns to the same context", () => {
    const events = [
      winEvt("fb1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:12:00.000Z", "Code Studio"),
      winEvt("fb2", "2026-03-09T09:12:00.000Z", "2026-03-09T09:12:00.500Z", "Video Call"),
      winEvt("fb3", "2026-03-09T09:12:00.500Z", "2026-03-09T09:24:00.500Z", "Terminal"),
    ];
    const focus = linkedDay(events);
    expect(focus.totalDistractions).toBe(0);
    expect(focus.deepFocusRuns).toHaveLength(1);
    expect(focus.deepFocusRuns[0]?.durationMs).toBe(24 * 60_000 + 500);
    expect(focus.deepFocusRuns[0]?.intervalIds).toHaveLength(3);

    const off = linkedDay(events, { passThroughMaxSeconds: 0 });
    expect(off.totalDistractions).toBe(1);
    expect(off.deepFocusRuns).toHaveLength(0);
  });

  it("gives flicker at the start of a stretch to the run after it, without bridging the idle break", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("fs1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
        winEvt("fs2", "2026-03-09T09:40:00.000Z", "2026-03-09T09:40:00.400Z", "Video Call"),
        winEvt("fs3", "2026-03-09T09:40:00.400Z", "2026-03-09T10:00:00.000Z", "Docs Reader"),
      ],
      idleEvents: [
        afkEvt("fsa1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z"),
        afkEvt("fsa2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:40:00.000Z", "afk"),
        afkEvt("fsa3", "2026-03-09T09:40:00.000Z", "2026-03-09T10:00:00.000Z"),
      ],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(focus.transitions).toEqual([]);
    const research = focus.runs.find((run) => run.contextLabel === "Research");
    expect(research?.start).toBe("2026-03-09T09:40:00.000Z");
    expect(research?.primaryIntervalId).not.toBe(research?.intervalIds[0]);
  });

  it("folds flicker at the end of a stretch into the run before it", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("fe1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:30:00.000Z", "Code Studio"),
        winEvt("fe2", "2026-03-09T09:30:00.000Z", "2026-03-09T09:30:00.300Z", "Video Call"),
      ],
      idleEvents: [
        afkEvt("fea1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:30:00.300Z"),
        afkEvt("fea2", "2026-03-09T09:30:00.300Z", "2026-03-09T10:00:00.000Z", "afk"),
      ],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(focus.totalDistractions).toBe(0);
    expect(focus.runs).toHaveLength(1);
    expect(focus.runs[0]?.end).toBe("2026-03-09T09:30:00.300Z");
  });

  it("keeps a run whole when the flicker is an unassigned app that isn't scored", () => {
    const events = [
      winEvt("fu1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:12:00.000Z", "Code Studio"),
      winEvt("fu2", "2026-03-09T09:12:00.000Z", "2026-03-09T09:12:00.500Z", "Finder"),
      winEvt("fu3", "2026-03-09T09:12:00.500Z", "2026-03-09T09:24:00.500Z", "Code Studio"),
    ];
    const focus = linkedDay(events);
    expect(focus.deepFocusRuns).toHaveLength(1);
    // The unscored visit links the two halves but adds no scored time.
    expect(focus.deepFocusRuns[0]?.durationMs).toBe(24 * 60_000);
    expect(focus.deepFocusRuns[0]?.intervalIds).toHaveLength(2);
    expect(focus.deepFocusRuns[0]?.intervalIds.some((id) => id.includes("Finder"))).toBe(false);
    expect(linkedDay(events, { passThroughMaxSeconds: 0 }).deepFocusRuns).toHaveLength(0);
  });

  it("leaves a long chain of short visits to normal counting", () => {
    const chain = (visitMs: number, visits: number) => {
      const events = [winEvt("fc0", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio")];
      let cursor = Date.parse("2026-03-09T09:10:00.000Z");
      for (let index = 0; index < visits; index += 1) {
        const app = index % 2 === 0 ? "Docs Reader" : "Video Call";
        events.push(winEvt(`fc${String(index + 1)}`, new Date(cursor).toISOString(), new Date(cursor + visitMs).toISOString(), app));
        cursor += visitMs;
      }
      events.push(winEvt("fcz", new Date(cursor).toISOString(), "2026-03-09T09:30:00.000Z", "Code Studio"));
      return linkedDay(events);
    };
    // Two 400 ms visits add up to under a second, so they stay inside the run.
    expect(chain(400, 2).totalDistractions).toBe(0);
    expect(chain(400, 2).deepFocusRuns).toHaveLength(1);
    // Four 600 ms visits add up to 2.4 seconds, so they count like any other brief visits.
    expect(chain(600, 4).totalDistractions).toBeGreaterThan(0);
    expect(chain(600, 4).deepFocusRuns).toHaveLength(0);
  });

  it("still counts a sub-second visit to a category tagged as Distraction", () => {
    const focus = linkedDay([
      winEvt("fd1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:12:00.000Z", "Code Studio"),
      winEvt("fd2", "2026-03-09T09:12:00.000Z", "2026-03-09T09:12:00.500Z", "Video Call"),
      winEvt("fd3", "2026-03-09T09:12:00.500Z", "2026-03-09T09:24:00.500Z", "Code Studio"),
    ], { categoryRoles: { "cat-meeting": "distraction" } });
    expect(focus.totalDistractions).toBe(1);
    expect(focus.transitions[0]?.reason).toBe("distraction-category");
  });

  it("counts the tool switch across an absorbed flicker as a same-context switch", () => {
    const focus = linkedDay([
      winEvt("fw1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:12:00.000Z", "Code Studio"),
      winEvt("fw2", "2026-03-09T09:12:00.000Z", "2026-03-09T09:12:00.500Z", "Video Call"),
      winEvt("fw3", "2026-03-09T09:12:00.500Z", "2026-03-09T09:24:00.500Z", "Terminal"),
    ]);
    expect(focus.sameContextSwitchCount).toBe(1);
  });

  it("links flicker across a one-millisecond watcher seam", () => {
    const focus = linkedDay([
      winEvt("fm1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio"),
      winEvt("fm2", "2026-03-09T09:10:00.001Z", "2026-03-09T09:10:00.501Z", "Video Call"),
      winEvt("fm3", "2026-03-09T09:10:00.501Z", "2026-03-09T09:20:00.000Z", "Docs Reader"),
    ]);
    expect(focus.totalDistractions).toBe(0);
    expect(focus.totalContextChanges).toBe(1);
  });

  it("handles flicker at the very start and end of the range", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("fr1", "2026-03-09T00:00:00.000Z", "2026-03-09T00:00:00.400Z", "Video Call"),
        winEvt("fr2", "2026-03-09T00:00:00.400Z", "2026-03-09T00:20:00.000Z", "Code Studio"),
        winEvt("fr3", "2026-03-09T23:40:00.000Z", "2026-03-09T23:59:59.600Z", "Docs Reader"),
        winEvt("fr4", "2026-03-09T23:59:59.600Z", "2026-03-10T00:00:00.000Z", "Video Call"),
      ],
      idleEvents: [
        afkEvt("fra1", "2026-03-09T00:00:00.000Z", "2026-03-09T00:20:00.000Z"),
        afkEvt("fra2", "2026-03-09T23:40:00.000Z", "2026-03-10T00:00:00.000Z"),
      ],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(focus.transitions).toEqual([]);
    expect(focus.runs.map((run) => [run.contextLabel, run.start, run.end])).toEqual([
      ["Development", "2026-03-09T00:00:00.000Z", "2026-03-09T00:20:00.000Z"],
      ["Research", "2026-03-09T23:40:00.000Z", "2026-03-10T00:00:00.000Z"],
    ]);
  });

  it("judges a flicker split by a title change by its whole length", () => {
    const split = (secondEnd: string) =>
      linkedDay([
        winEvt("fl1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z", "Code Studio"),
        winEvt("fl2", "2026-03-09T09:10:00.000Z", "2026-03-09T09:10:00.600Z", "Video Call", { title: "Lobby" }),
        winEvt("fl3", "2026-03-09T09:10:00.600Z", secondEnd, "Video Call", { title: "Call" }),
        winEvt("fl4", secondEnd, "2026-03-09T09:20:00.000Z", "Code Studio"),
      ]);
    expect(split("2026-03-09T09:10:00.900Z").totalDistractions).toBe(0);
    expect(split("2026-03-09T09:10:01.200Z").totalDistractions).toBe(1);
  });
});

describe("Unknown hatching ignores watcher seams (#144)", () => {
  it("keeps a busy bin with one-millisecond seams unhatched and still reports the exact Unknown time", () => {
    const { report, focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("sm1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
        winEvt("sm2", "2026-03-09T09:20:00.001Z", "2026-03-09T09:40:00.000Z", "Terminal"),
        winEvt("sm3", "2026-03-09T09:40:00.001Z", "2026-03-09T10:00:00.000Z", "Code Studio"),
        winEvt("gap1", "2026-03-09T10:00:00.000Z", "2026-03-09T10:20:00.000Z", "Code Studio"),
        winEvt("gap2", "2026-03-09T10:30:00.000Z", "2026-03-09T10:50:00.000Z", "Code Studio"),
      ],
      idleEvents: [afkEvt("sma", "2026-03-09T09:00:00.000Z", "2026-03-09T10:50:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    const seamCell = focus.cells.find((cell) => cell.cellKey === "2026-03-09:9");
    expect(seamCell?.unknownMs).toBe(2);
    expect(seamCell?.seamUnknownMs).toBe(2);
    expect(seamCell && hasMissingCoverage(seamCell)).toBe(false);

    const gapCell = focus.cells.find((cell) => cell.cellKey === "2026-03-09:10");
    expect(gapCell?.unknownMs).toBe(10 * 60_000);
    expect(gapCell?.seamUnknownMs).toBe(0);
    expect(gapCell && hasMissingCoverage(gapCell)).toBe(true);

    const categories = computeCategoryHeatmap({
      reportingTimeZone: report.reportingTimeZone,
      rangeStart: report.range.start,
      rangeEnd: report.range.end,
      byDay: report.byDay,
      intervals: report.intervals,
      coverageSpans: report.coverageSpans,
      categories: createDefaultGlobalCategories(),
      binMinutes: 60,
    });
    const categorySeamCell = categories.cells.find((cell) => cell.cellKey === "2026-03-09:9");
    expect(categorySeamCell && hasMissingCoverage(categorySeamCell)).toBe(false);
  });

  it("treats a few milliseconds of other Unknown time as jitter but hatches a second or more", () => {
    const jitter = (secondStart: string) =>
      runFocusCase({
        query: utcMar9,
        windowEvents: [
          winEvt("jt1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:30:00.000Z", "Code Studio"),
          winEvt("jt2", secondStart, "2026-03-09T09:59:00.000Z", "Code Studio"),
        ],
        idleEvents: [afkEvt("jta", "2026-03-09T09:00:00.000Z", "2026-03-09T09:59:00.000Z")],
        rules: STANDARD_TEST_CATEGORY_RULES,
      }).focus.cells.find((cell) => cell.cellKey === "2026-03-09:9");
    const fewMs = jitter("2026-03-09T09:30:00.005Z");
    expect(fewMs?.unknownMs).toBe(5);
    expect(fewMs?.seamUnknownMs).toBe(0);
    expect(fewMs && hasMissingCoverage(fewMs)).toBe(false);
    const oneSecond = jitter("2026-03-09T09:30:01.000Z");
    expect(oneSecond && hasMissingCoverage(oneSecond)).toBe(true);
    expect(hasMissingCoverage({ unknownMs: 1500, seamUnknownMs: 600 })).toBe(false);
  });

  it("keeps a day with only watcher seams complete in the daily summary", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("ds1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio"),
        winEvt("ds2", "2026-03-09T09:20:00.001Z", "2026-03-09T09:40:00.000Z", "Terminal"),
      ],
      idleEvents: [afkEvt("dsa", "2026-03-09T09:00:00.000Z", "2026-03-09T09:40:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(focus.cells.find((cell) => cell.cellKey === "2026-03-09:9")?.seamUnknownMs).toBe(1);
    expect(focus.daily[0]?.observationState).toBe("complete");

    // Jitter spread over several hours never adds up to a partial day when no hour misses coverage.
    const { focus: jitterDay } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("dj1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:00:00.000Z", "Code Studio"),
        winEvt("dj2", "2026-03-09T10:00:00.600Z", "2026-03-09T11:00:00.000Z", "Code Studio"),
        winEvt("dj3", "2026-03-09T11:00:00.600Z", "2026-03-09T12:00:00.000Z", "Code Studio"),
      ],
      idleEvents: [afkEvt("dja", "2026-03-09T09:00:00.000Z", "2026-03-09T12:00:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    expect(jitterDay.cells.filter((cell) => cell.unknownMs > 0)).toHaveLength(2);
    expect(jitterDay.daily[0]?.observationState).toBe("complete");
  });

  it("counts a seam at a bin boundary in the bin where it sits", () => {
    const { focus } = runFocusCase({
      query: utcMar9,
      windowEvents: [
        winEvt("sb1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:59:59.999Z", "Code Studio"),
        winEvt("sb2", "2026-03-09T10:00:00.000Z", "2026-03-09T10:30:00.000Z", "Code Studio"),
      ],
      idleEvents: [afkEvt("sba", "2026-03-09T09:00:00.000Z", "2026-03-09T10:30:00.000Z")],
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    const cell = focus.cells.find((item) => item.cellKey === "2026-03-09:9");
    expect(cell?.seamUnknownMs).toBe(1);
    expect(cell && hasMissingCoverage(cell)).toBe(false);
    expect(focus.cells.find((item) => item.cellKey === "2026-03-09:10")?.unknownMs).toBe(0);
  });
});
