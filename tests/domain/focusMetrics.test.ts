import { describe, expect, it } from "vitest";
import {
  computeActivityReport,
  computeFocusAnalysis,
  createDefaultGlobalCategories,
  DEFAULT_FOCUS_METRIC_SETTINGS,
  FOCUS_COUNTING_EXAMPLES,
  getLocalWeekRange,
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
import { loadDenseWeekWorkstationAlpha } from "../helpers/reportFixtures.ts";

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

const standardRules: AssignmentRuleDraftInput[] = [
  {
    id: "r-dev",
    name: "Dev",
    enabled: true,
    priority: 0,
    matchMode: "any",
    conditions: [
      { field: "app", operator: "equals", value: "Code Studio" },
      { field: "app", operator: "equals", value: "Terminal" },
    ],
    projectId: null,
    categoryId: "cat-development",
  },
  {
    id: "r-meet",
    name: "Meeting",
    enabled: true,
    priority: 1,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Video Call" }],
    projectId: null,
    categoryId: "cat-meeting",
  },
  {
    id: "r-research",
    name: "Research",
    enabled: true,
    priority: 2,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Docs Reader" }],
    projectId: null,
    categoryId: "cat-research",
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
  readonly incompleteRanges?: readonly { readonly start: string; readonly end: string }[];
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
    ...(input.incompleteRanges !== undefined ? { incompleteRanges: input.incompleteRanges } : {}),
    categories,
    projects,
    binMinutes: input.binMinutes ?? 60,
    ...(input.settings !== undefined ? { settings: input.settings } : {}),
  });
  return { report, focus };
}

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

    // Prototype key like "constructor" never leaks a non-role value
    const { focus: protoSafe } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: [
        { bucketId: "w", eventId: "p1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:30:00.000Z", app: "Code Studio", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "pa1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:30:00.000Z", status: "not-afk" },
      ],
      rules: [
        { id: "r-proto", name: "Proto", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "constructor" },
      ],
    });
    expect(protoSafe.runs[0]?.role).toBe("neutral");
  });

  it("separates same-context switches (0), brief detours (1), brief returns to anchor (0), session-start brief detours (0 return double-count), sustained changes, user-labeled distractions, and idle/unknown gaps", () => {
    const { focus } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: [
        // Same context (Dev): Code Studio -> Terminal = 0 transitions
        { bucketId: "w", eventId: "w1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:20:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "w2", deviceId: "work-mac", start: "2026-03-09T09:20:00.000Z", end: "2026-03-09T09:30:00.000Z", app: "Terminal", title: "p" },
        // Chained brief detours with a 1m brief return to Dev: Dev -> Chat 1m -> Dev 1m -> Chat 1m -> Dev 18m = 2 distractions, 0 context changes!
        { bucketId: "w", eventId: "w3", deviceId: "work-mac", start: "2026-03-09T09:30:00.000Z", end: "2026-03-09T09:31:00.000Z", app: "Video Call", title: "p" },
        { bucketId: "w", eventId: "w4", deviceId: "work-mac", start: "2026-03-09T09:31:00.000Z", end: "2026-03-09T09:32:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "w5", deviceId: "work-mac", start: "2026-03-09T09:32:00.000Z", end: "2026-03-09T09:33:00.000Z", app: "Video Call", title: "p" },
        { bucketId: "w", eventId: "w6", deviceId: "work-mac", start: "2026-03-09T09:33:00.000Z", end: "2026-03-09T09:51:00.000Z", app: "Code Studio", title: "p" },
        // Sustained change to Research (24m) = 1 context change
        { bucketId: "w", eventId: "w7", deviceId: "work-mac", start: "2026-03-09T09:51:00.000Z", end: "2026-03-09T10:15:00.000Z", app: "Docs Reader", title: "p" },
        // Idle 10m -> Meeting 20m = 0 transitions
        { bucketId: "w", eventId: "w8", deviceId: "work-mac", start: "2026-03-09T10:25:00.000Z", end: "2026-03-09T10:45:00.000Z", app: "Video Call", title: "p" },
        // Unknown 10m (no AFK) -> Dev 25m = 0 transitions
        { bucketId: "w", eventId: "w9", deviceId: "work-mac", start: "2026-03-09T10:45:00.000Z", end: "2026-03-09T10:55:00.000Z", app: "Notebook", title: "p" },
        { bucketId: "w", eventId: "w10", deviceId: "work-mac", start: "2026-03-09T10:55:00.000Z", end: "2026-03-09T11:20:00.000Z", app: "Code Studio", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "a1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T10:15:00.000Z", status: "not-afk" },
        { bucketId: "a", eventId: "a2", deviceId: "work-mac", start: "2026-03-09T10:15:00.000Z", end: "2026-03-09T10:25:00.000Z", status: "afk" },
        { bucketId: "a", eventId: "a3", deviceId: "work-mac", start: "2026-03-09T10:25:00.000Z", end: "2026-03-09T10:45:00.000Z", status: "not-afk" },
        { bucketId: "a", eventId: "a4", deviceId: "work-mac", start: "2026-03-09T10:55:00.000Z", end: "2026-03-09T11:20:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
    });

    expect(focus.sameContextSwitchCount).toBe(1);
    expect(focus.totalDistractions).toBe(2);
    expect(focus.totalContextChanges).toBe(1);
    expect(focus.transitions[0]?.reason).toBe("brief-detour");
    expect(focus.transitions[1]?.reason).toBe("brief-detour");
    expect(focus.transitions[2]?.reason).toBe("sustained-change");
    expect(focus.cells.find((c) => c.cellKey === "2026-03-09:10")?.unknownMs).toBe(10 * 60_000);
    expect(focus.daily[0]?.observationState).toBe("partial");

    // Session starting with a brief run (Dev 1m -> Meeting 1m -> Dev 30m) = 1 distraction, 0 context changes!
    const { focus: briefStart } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: [
        { bucketId: "w", eventId: "bs1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:01:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "bs2", deviceId: "work-mac", start: "2026-03-09T09:01:00.000Z", end: "2026-03-09T09:02:00.000Z", app: "Video Call", title: "p" },
        { bucketId: "w", eventId: "bs3", deviceId: "work-mac", start: "2026-03-09T09:02:00.000Z", end: "2026-03-09T09:32:00.000Z", app: "Code Studio", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "bsa1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:32:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
    });
    expect(briefStart.totalDistractions).toBe(1);
    expect(briefStart.totalContextChanges).toBe(0);

    // User-labeled distraction followed by a DIFFERENT sustained context (Dev -> Meeting[distraction] 10m -> Research 20m)
    // = 1 distraction + 1 context change (Dev -> Research)!
    const { focus: distToNew } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: [
        { bucketId: "w", eventId: "dn1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:20:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "dn2", deviceId: "work-mac", start: "2026-03-09T09:20:00.000Z", end: "2026-03-09T09:30:00.000Z", app: "Video Call", title: "p" },
        { bucketId: "w", eventId: "dn3", deviceId: "work-mac", start: "2026-03-09T09:30:00.000Z", end: "2026-03-09T09:50:00.000Z", app: "Docs Reader", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "dna1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:50:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
      settings: { categoryRoles: { "cat-meeting": "distraction" } },
    });
    expect(distToNew.totalDistractions).toBe(1);
    expect(distToNew.transitions[0]?.reason).toBe("distraction-category");
    expect(distToNew.totalContextChanges).toBe(1);
    expect(distToNew.transitions[1]?.fromContextLabel).toBe("Development");
    expect(distToNew.transitions[1]?.toContextLabel).toBe("Research");
  });

  it("never infers transitions from uncategorized app switches by default, supports category-and-project and explicit app-or-site modes, and ignores range-end truncated brief runs", () => {
    // Two uncategorized apps + a 1m trailing run truncated at rangeEnd
    const uncatEvents: ObservedWindowEventInput[] = [
      { bucketId: "w", eventId: "u1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:20:00.000Z", app: "Code Studio", title: "p" },
      { bucketId: "w", eventId: "u2", deviceId: "work-mac", start: "2026-03-09T09:20:00.000Z", end: "2026-03-09T09:22:00.000Z", app: "Team Chat", title: "p" },
      { bucketId: "w", eventId: "u3", deviceId: "work-mac", start: "2026-03-09T09:22:00.000Z", end: "2026-03-09T09:42:00.000Z", app: "Docs Reader", title: "p" },
      { bucketId: "w", eventId: "u4", deviceId: "work-mac", start: "2026-03-09T23:59:00.000Z", end: "2026-03-10T00:00:00.000Z", app: "Terminal", title: "p" },
    ];
    const uncatIdle: ObservedIdleEventInput[] = [
      { bucketId: "a", eventId: "ua1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:42:00.000Z", status: "not-afk" },
      { bucketId: "a", eventId: "ua2", deviceId: "work-mac", start: "2026-03-09T23:59:00.000Z", end: "2026-03-10T00:00:00.000Z", status: "not-afk" },
    ];

    // Default "category" mode: uncategorized apps stay grouped in Unassigned -> 0 transitions!
    const { focus: defaultCat } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: uncatEvents,
      idleEvents: uncatIdle,
    });
    expect(defaultCat.hasUnassignedActiveTime).toBe(true);
    expect(defaultCat.totalContextChanges).toBe(0);
    expect(defaultCat.totalDistractions).toBe(0);
    expect(defaultCat.sameContextSwitchCount).toBe(2);

    // Explicit "app-or-site" mode: counts brief-switch distraction + sustained context change,
    // while NOT counting the 1m run truncated at rangeEnd!
    const { focus: toolMode } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: uncatEvents,
      idleEvents: uncatIdle,
      settings: { contextBasis: "app-or-site" },
    });
    expect(toolMode.totalDistractions).toBe(1);
    expect(toolMode.transitions[0]?.reason).toBe("brief-switch");
    expect(toolMode.totalContextChanges).toBe(1);
    expect(toolMode.transitions[1]?.fromContextLabel).toBe("Code Studio");
    expect(toolMode.transitions[1]?.toContextLabel).toBe("Docs Reader");

    // Same category (Development), DIFFERENT projects (Atlas -> Orbit):
    // 0 context changes in "category" mode vs 1 context change in "category-and-project" mode!
    const projRules: AssignmentRuleDraftInput[] = [
      { id: "rp1", name: "Atlas Dev", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: "proj-atlas", categoryId: "cat-development" },
      { id: "rp2", name: "Orbit Dev", enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Terminal" }], projectId: "proj-orbit", categoryId: "cat-development" },
    ];
    const projWin: ObservedWindowEventInput[] = [
      { bucketId: "w", eventId: "pw1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:20:00.000Z", app: "Code Studio", title: "p" },
      { bucketId: "w", eventId: "pw2", deviceId: "work-mac", start: "2026-03-09T09:20:00.000Z", end: "2026-03-09T09:40:00.000Z", app: "Terminal", title: "p" },
    ];
    const projIdle: ObservedIdleEventInput[] = [
      { bucketId: "a", eventId: "pa1", deviceId: "work-mac", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:40:00.000Z", status: "not-afk" },
    ];

    const { focus: catOnly } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: projWin,
      idleEvents: projIdle,
      rules: projRules,
      settings: { contextBasis: "category" },
    });
    const { focus: catAndProj } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-09", reportingTimeZone: "UTC" },
      windowEvents: projWin,
      idleEvents: projIdle,
      rules: projRules,
      settings: { contextBasis: "category-and-project" },
    });
    expect(catOnly.totalContextChanges).toBe(0);
    expect(catAndProj.totalContextChanges).toBe(1);
    expect(catAndProj.transitions[0]?.fromContextLabel).toBe("Development · Atlas");
    expect(catAndProj.transitions[0]?.toContextLabel).toBe("Development · Orbit");
  });

  it("handles empty days, missing-observation days (null line plot), absent coverageSpans, incompleteRanges, and midnight crossings", () => {
    const { focus } = runFocusCase({
      query: {
        kind: "half-open-range",
        deviceId: "work-mac",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-13T00:00:00.000Z",
        reportingTimeZone: "UTC",
      },
      windowEvents: [
        { bucketId: "w", eventId: "m1", deviceId: "work-mac", start: "2026-03-09T23:30:00.000Z", end: "2026-03-10T00:30:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "m2", deviceId: "work-mac", start: "2026-03-12T10:00:00.000Z", end: "2026-03-12T10:30:00.000Z", app: "Terminal", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "ma1", deviceId: "work-mac", start: "2026-03-09T23:30:00.000Z", end: "2026-03-10T00:30:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
    });

    expect(focus.totalContextChanges).toBe(0);
    expect(focus.totalDistractions).toBe(0);
    expect(focus.longestFocusRun?.durationMs).toBe(60 * 60_000);
    expect(focus.overallFocusScore).toBe(100);
    expect(focus.daily[2]?.observationState).toBe("empty");
    expect(focus.daily[2]?.contextChangesPlot).toBe(0);
    expect(focus.daily[3]?.observationState).toBe("missing");
    expect(focus.daily[3]?.contextChangesPlot).toBeNull();
    expect(focus.daily[3]?.distractionsPlot).toBeNull();

    // Absent optional coverageSpans degrades gracefully while still marking Unknown days via byDay.unknownMs
    const { focus: withoutCov } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-12", reportingTimeZone: "UTC" },
      windowEvents: [
        { bucketId: "w", eventId: "wc1", deviceId: "work-mac", start: "2026-03-12T10:00:00.000Z", end: "2026-03-12T10:30:00.000Z", app: "Terminal", title: "p" },
      ],
      idleEvents: [],
      omitCoverageSpans: true,
    });
    expect(withoutCov.daily[0]?.observationState).toBe("missing");
    expect(withoutCov.daily[0]?.contextChangesPlot).toBeNull();
    expect(withoutCov.summaries.some((s) => s.id === "unknown-coverage")).toBe(true);
  });

  it("conserves reference-week totals and per-cell counts across 60m, 30m, 23h/25h DST, and 30m-binned Australia/Lord_Howe DST", () => {
    const { dataset, device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);

    const { report, focus: f60 } = runFocusCase({
      query: {
        kind: "half-open-range",
        deviceId: device.deviceId,
        start: week.start,
        end: week.end,
        reportingTimeZone: dataset.reportingTimeZone,
      },
      windowEvents,
      idleEvents,
      rules: standardRules,
      binMinutes: 60,
    });
    expect(f60.totalActiveMs).toBe(report.totals.filteredActiveMs);
    expect(f60.totalIdleMs).toBe(report.totals.idleMs);
    expect(f60.totalUnknownMs).toBe(report.totals.unknownMs);
    expect(f60.daily.reduce((acc, d) => acc + d.contextChanges, 0)).toBe(f60.totalContextChanges);
    expect(f60.cells.reduce((acc, c) => acc + c.contextChanges, 0)).toBe(f60.totalContextChanges);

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
    expect(f30.totalActiveMs).toBe(f60.totalActiveMs);
    expect(f30.cells.reduce((acc, c) => acc + c.activeMs, 0)).toBe(f60.totalActiveMs);
    expect(f30.cells.reduce((acc, c) => acc + c.contextChanges, 0)).toBe(f30.totalContextChanges);
    expect(f30.cells.reduce((acc, c) => acc + c.distractions, 0)).toBe(f30.totalDistractions);

    // 23h spring-forward, 25h fall-back, and Australia/Lord_Howe 30m skipped slot in 30m bins
    const { focus: springDst } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-03-08", reportingTimeZone: "America/New_York" },
      windowEvents: [
        { bucketId: "w", eventId: "sp1", deviceId: "work-mac", start: "2026-03-08T06:30:00.000Z", end: "2026-03-08T07:30:00.000Z", app: "Code Studio", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "spa1", deviceId: "work-mac", start: "2026-03-08T06:30:00.000Z", end: "2026-03-08T07:30:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
    });
    expect(springDst.cells.find((c) => c.slotIndex === 2)?.dstSkipped).toBe(true);

    const { focus: fallDst } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-11-01", reportingTimeZone: "America/New_York" },
      windowEvents: [
        { bucketId: "w", eventId: "fd1", deviceId: "work-mac", start: "2026-11-01T05:00:00.000Z", end: "2026-11-01T05:45:00.000Z", app: "Code Studio", title: "p" },
        { bucketId: "w", eventId: "fd2", deviceId: "work-mac", start: "2026-11-01T05:45:00.000Z", end: "2026-11-01T06:30:00.000Z", app: "Video Call", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "fda1", deviceId: "work-mac", start: "2026-11-01T05:00:00.000Z", end: "2026-11-01T06:30:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
    });
    expect(fallDst.cells.find((c) => c.slotIndex === 1)?.dstRepeated).toBe(true);
    expect(fallDst.cells.find((c) => c.slotIndex === 1)?.contextChanges).toBe(1);

    // Australia/Lord_Howe 2026-10-04 skips 02:00-02:30 (slot 4 in 30m bins!)
    const { focus: lh30 } = runFocusCase({
      query: { kind: "local-day", deviceId: "work-mac", localDate: "2026-10-04", reportingTimeZone: "Australia/Lord_Howe" },
      windowEvents: [
        { bucketId: "w", eventId: "lh1", deviceId: "work-mac", start: "2026-10-03T22:30:00.000Z", end: "2026-10-03T23:00:00.000Z", app: "Code Studio", title: "p" },
      ],
      idleEvents: [
        { bucketId: "a", eventId: "lha1", deviceId: "work-mac", start: "2026-10-03T22:30:00.000Z", end: "2026-10-03T23:00:00.000Z", status: "not-afk" },
      ],
      rules: standardRules,
      binMinutes: 30,
    });
    expect(lh30.cells.find((c) => c.slotIndex === 4)?.dstSkipped).toBe(true);
    expect(lh30.cells.find((c) => c.slotIndex === 19)?.activeMs).toBe(30 * 60_000);
    expect(lh30.cells.find((c) => c.slotIndex === 19)?.focusScore).toBe(100);
  });
});
