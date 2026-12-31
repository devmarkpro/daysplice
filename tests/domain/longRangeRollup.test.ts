import { describe, expect, it } from "vitest";
import {
  assembleLongRangeRollup,
  computeActivityReport,
  createDefaultGlobalCategories,
  extractDailyRollupFactsFromChunk,
  getLocalCustomRange,
  getLocalDayRange,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  UNASSIGNED_FILTER_VALUE,
  type AssignmentRule,
  type DailyRollupFacts,
  type ObservedIdleEventInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
  type Project,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

const NOW_ISO = "2026-03-01T00:00:00.000Z";
const PROJECTS: readonly Project[] = [
  {
    id: "proj-atlas",
    name: "Atlas",
    color: "teal",
    archivedAt: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: "proj-orbit",
    name: "Orbit",
    color: "indigo",
    archivedAt: null,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
];
const CATEGORIES = createDefaultGlobalCategories(NOW_ISO);
const RULES: readonly AssignmentRule[] = [
  {
    id: "rule-code",
    name: "Code Studio -> Atlas/Dev",
    enabled: true,
    priority: 0,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
    projectId: "proj-atlas",
    categoryId: "cat-development",
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
  {
    id: "rule-docs",
    name: "docs.example -> Orbit/Research",
    enabled: true,
    priority: 1,
    matchMode: "all",
    conditions: [{ field: "site", operator: "equals", value: "docs.example" }],
    projectId: "proj-orbit",
    categoryId: "cat-research",
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
  },
];

describe("long-range rollup extraction and assembly", () => {
  it("matches single-day and multi-day computeActivityReport totals to the exact millisecond across DST and midnight crossings", () => {
    const tz = "America/New_York";
    // 4 days spanning spring-forward DST (2026-03-08 = 23h) and a midnight crossing (Mar 7 23:30 -> Mar 8 00:30 EST)
    const bounds = getLocalCustomRange("2026-03-07", "2026-03-10", tz);

    const windowEvents: ObservedWindowEventInput[] = [
      // Overnight span across 2026-03-07 -> 2026-03-08 midnight (EST = UTC-5)
      {
        eventId: "w1",
        bucketId: "b-win",
        deviceId: "dev-1",
        app: "Code Studio",
        title: "SECRET-WINDOW-TITLE-NEVER-LEAK",
        start: "2026-03-08T04:30:00.000Z", // Mar 7 23:30 EST
        end: "2026-03-08T05:30:00.000Z", // Mar 8 00:30 EST
      },
      // Foreground Chrome attributed to docs.example across spring-forward jump (01:30 EST -> 03:30 EDT = 60m elapsed)
      {
        eventId: "w2",
        bucketId: "b-win",
        deviceId: "dev-1",
        app: "Google Chrome",
        title: "Private Docs Tab",
        start: "2026-03-08T06:30:00.000Z",
        end: "2026-03-08T07:30:00.000Z",
      },
      // Unassigned app on Mar 10 (EDT = UTC-4)
      {
        eventId: "w3",
        bucketId: "b-win",
        deviceId: "dev-1",
        app: "Sketch Pad",
        title: "Confidential sketch",
        start: "2026-03-10T14:00:00.000Z",
        end: "2026-03-10T15:00:00.000Z",
      },
    ];

    const idleEvents: ObservedIdleEventInput[] = [
      {
        eventId: "a1",
        bucketId: "b-afk",
        deviceId: "dev-1",
        status: "not-afk",
        start: "2026-03-08T04:30:00.000Z",
        end: "2026-03-08T07:30:00.000Z",
      },
      {
        eventId: "a2",
        bucketId: "b-afk",
        deviceId: "dev-1",
        status: "afk",
        start: "2026-03-08T15:00:00.000Z",
        end: "2026-03-08T15:45:00.000Z",
      },
      {
        eventId: "a3",
        bucketId: "b-afk",
        deviceId: "dev-1",
        status: "not-afk",
        start: "2026-03-10T14:00:00.000Z",
        end: "2026-03-10T15:00:00.000Z",
      },
    ];

    const webEvents: ObservedWebEventInput[] = [
      {
        eventId: "web1",
        bucketId: "b-web",
        deviceId: "dev-1",
        browserFamily: "chrome",
        url: "https://docs.example/private/path?secret=1#frag",
        incognito: false,
        start: "2026-03-08T06:30:00.000Z",
        end: "2026-03-08T07:30:00.000Z",
      },
    ];

    // Manual entry overlapping first 15m of Sketch Pad on Mar 10 -> replaces covered time in Edited only!
    const entries: SavedTimelineEntry[] = [
      {
        id: "entry-1",
        deviceId: "dev-1",
        kind: "manual",
        label: "SECRET-MANUAL-LABEL",
        note: "SECRET-PRIVATE-NOTE",
        start: "2026-03-10T14:00:00.000Z",
        end: "2026-03-10T14:15:00.000Z",
        projectId: "proj-atlas",
        categoryId: "cat-meeting",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ];

    // Reference full-range computeActivityReport
    const fullObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "dev-1",
        reportingTimeZone: tz,
        start: bounds.start,
        end: bounds.end,
      },
      windowEvents,
      idleEvents,
      webEvents,
      rules: RULES,
    });
    const fullEdited = reconstructEditedTimeline({
      deviceId: "dev-1",
      observed: fullObserved,
      entries,
      hiddenSpans: [],
      fieldOverrides: [],
    });

    // Simulate two separate 2-day chunks (splitting right across the midnight-crossing event!)
    const chunks = [
      ["2026-03-07", "2026-03-08"],
      ["2026-03-09", "2026-03-10"],
    ] as const;

    const dailyFacts: DailyRollupFacts[] = [];
    for (const chunkDates of chunks) {
      const firstDay = getLocalDayRange(chunkDates[0], tz);
      const lastDay = getLocalDayRange(chunkDates[1], tz);
      const chunkObserved = reconstructObservedTimeline({
        query: {
          kind: "half-open-range",
          deviceId: "dev-1",
          reportingTimeZone: tz,
          start: firstDay.start,
          end: lastDay.end,
        },
        windowEvents,
        idleEvents,
        webEvents,
        rules: RULES,
      });
      const chunkEdited = reconstructEditedTimeline({
        deviceId: "dev-1",
        observed: chunkObserved,
        entries,
        hiddenSpans: [],
        fieldOverrides: [],
      });
      dailyFacts.push(
        ...extractDailyRollupFactsFromChunk({
          dates: chunkDates,
          reportingTimeZone: tz,
          watcherState: "ok",
          observed: chunkObserved,
          edited: chunkEdited,
          incompleteRanges: [],
        }),
      );
    }

    // Privacy invariant: zero private titles, full URLs, notes, or manual labels in extracted facts
    const serializedFacts = JSON.stringify(dailyFacts);
    expect(serializedFacts).not.toContain("SECRET-WINDOW-TITLE-NEVER-LEAK");
    expect(serializedFacts).not.toContain("SECRET-PRIVATE-NOTE");
    expect(serializedFacts).not.toContain("SECRET-MANUAL-LABEL");
    expect(serializedFacts).not.toContain("secret=1");
    expect(serializedFacts).not.toContain("/private/path");

    for (const basis of ["edited", "observed"] as const) {
      for (const filter of [
        { projectId: null, categoryId: null },
        { projectId: "proj-atlas", categoryId: null },
        { projectId: null, categoryId: UNASSIGNED_FILTER_VALUE },
      ]) {
        const expected = computeActivityReport({
          basis,
          reportingTimeZone: tz,
          rangeStart: bounds.start,
          rangeEnd: bounds.end,
          rangeDurationMs: bounds.durationMs,
          observed: fullObserved,
          edited: fullEdited,
          projects: PROJECTS,
          categories: CATEGORIES,
          filter,
        });

        const rollup = assembleLongRangeRollup({
          basis,
          reportingTimeZone: tz,
          bounds,
          dailyFacts,
          deviceWindowWatcher: "present",
          projects: PROJECTS,
          categories: CATEGORIES,
          filter,
        });

        expect(rollup.totals).toEqual(expected.totals);
        expect(rollup.byCategory.map((r) => [r.filterValue, r.durationMs])).toEqual(
          expected.byCategory.map((r) => [r.filterValue, r.durationMs]),
        );
        expect(rollup.byProject.map((r) => [r.filterValue, r.durationMs])).toEqual(
          expected.byProject.map((r) => [r.filterValue, r.durationMs]),
        );
        expect(rollup.byAttribution.map((r) => [r.key, r.durationMs, r.viaApps])).toEqual(
          expected.byAttribution.map((r) => [r.key, r.durationMs, r.viaApps]),
        );
        expect(rollup.byDay.map((d) => [d.localDate, d.filteredActiveMs, d.idleMs, d.unknownMs])).toEqual(
          expected.byDay.map((d) => [d.localDate, d.filteredActiveMs, d.idleMs, d.unknownMs]),
        );

        // Website attribution replaces Chrome without double counting
        if (filter.projectId === null && filter.categoryId === null) {
          expect(rollup.byAttribution.find((r) => r.key === "site:docs.example")?.viaApps).toEqual([
            "Google Chrome",
          ]);
          expect(rollup.byAttribution.find((r) => r.key === "app:Google Chrome")).toBeUndefined();
        }

        // Week and Month series conserve exact filteredActiveMs and rangeDurationMs
        expect(rollup.byWeek.reduce((s, w) => s + w.filteredActiveMs, 0)).toBe(
          rollup.totals.filteredActiveMs,
        );
        expect(rollup.byMonth.reduce((s, m) => s + m.filteredActiveMs, 0)).toBe(
          rollup.totals.filteredActiveMs,
        );
        expect(rollup.byDay.find((d) => d.localDate === "2026-03-08")?.rangeDurationMs).toBe(
          23 * 60 * 60_000,
        );
        // Empty day (2026-03-09) explicitly labeled empty
        expect(rollup.byDay.find((d) => d.localDate === "2026-03-09")?.coverageState).toBe("empty");
      }
    }
  });

  it("caps top attributions while preserving Unattributed and conserving exact filteredActiveMs", () => {
    const bounds = getLocalCustomRange("2026-03-01", "2026-03-01", "UTC");
    const dayRange = getLocalDayRange("2026-03-01", "UTC");

    const cells = [
      ...Array.from({ length: 8 }, (_, idx) => ({
        entryKind: "active" as const,
        projectId: "proj-atlas",
        categoryId: "cat-development",
        attributionKind: "app" as const,
        attributionKey: `app:Tool-${String(idx + 1)}`,
        attributionLabel: `Tool-${String(idx + 1)}`,
        viaApps: [] as readonly string[],
        durationMs: (10 - idx) * 60_000,
      })),
      // Smallest entry is a manual Unattributed entry that would otherwise fall into the tail
      {
        entryKind: "manual-entry" as const,
        projectId: "proj-atlas",
        categoryId: "cat-meeting",
        attributionKind: "unattributed" as const,
        attributionKey: "unattributed",
        attributionLabel: "Unattributed",
        viaApps: [] as readonly string[],
        durationMs: 60_000,
      },
    ];

    const dailyFacts: DailyRollupFacts[] = [
      {
        localDate: "2026-03-01",
        start: dayRange.start,
        end: dayRange.end,
        rangeDurationMs: dayRange.durationMs,
        watcherState: "ok",
        incompleteRanges: [
          {
            watcher: "window",
            bucketId: "b-win",
            start: "2026-03-01T10:00:00.000Z",
            end: "2026-03-01T11:00:00.000Z",
            reason: "request-budget-exceeded",
          },
        ],
        webIncompleteRanges: [],
        observed: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells: cells.slice(0, 8) },
        edited: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells },
      },
    ];

    const rollup = assembleLongRangeRollup({
      basis: "edited",
      reportingTimeZone: "UTC",
      bounds,
      dailyFacts,
      deviceWindowWatcher: "present",
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
      maxAttributionRows: 4,
    });

    expect(rollup.byAttribution).toHaveLength(4);
    expect(rollup.byAttribution.some((r) => r.kind === "unattributed")).toBe(true);
    expect(rollup.otherAttribution.itemCount).toBe(5);
    const totalAttr =
      rollup.byAttribution.reduce((s, r) => s + r.durationMs, 0) +
      rollup.otherAttribution.durationMs;
    expect(totalAttr).toBe(rollup.totals.filteredActiveMs);
    expect(rollup.truncated).toBe(true);
    expect(rollup.coverage.partialDays).toBe(1);
    expect(rollup.byDay[0]?.coverageState).toBe("partial");
  });

  it("matches computeActivityReport across fall-back 25h DST, hidden spans, field overrides, __unassigned__ project filter, and missing-watcher / unconfirmed-only coverage", () => {
    const tz = "America/New_York";
    // Fall-back DST Sunday 2026-11-01 (25h day: 04:00Z .. 2026-11-02T05:00Z) + Mon 2026-11-02
    const bounds = getLocalCustomRange("2026-11-01", "2026-11-02", tz);

    const windowEvents: ObservedWindowEventInput[] = [
      // Spans repeated 01:00-02:00 fall-back hour (05:30Z -> 07:30Z = exact 2h elapsed)
      {
        eventId: "fb-1",
        bucketId: "b-win",
        deviceId: "dev-1",
        app: "Code Studio",
        title: "Fall-back work",
        start: "2026-11-01T05:30:00.000Z",
        end: "2026-11-01T07:30:00.000Z",
      },
      {
        eventId: "fb-2",
        bucketId: "b-win",
        deviceId: "dev-1",
        app: "Sketch Pad",
        title: "Unassigned work",
        start: "2026-11-02T15:00:00.000Z",
        end: "2026-11-02T16:00:00.000Z",
      },
    ];
    const idleEvents: ObservedIdleEventInput[] = [
      {
        eventId: "fb-a1",
        bucketId: "b-afk",
        deviceId: "dev-1",
        status: "not-afk",
        start: "2026-11-01T05:30:00.000Z",
        end: "2026-11-01T07:30:00.000Z",
      },
      {
        eventId: "fb-a2",
        bucketId: "b-afk",
        deviceId: "dev-1",
        status: "not-afk",
        start: "2026-11-02T15:00:00.000Z",
        end: "2026-11-02T16:00:00.000Z",
      },
    ];

    // Hide first 30m of Code Studio on fall-back day; override Sketch Pad category to cat-study (leaving project unassigned)
    const hiddenSpans = [
      {
        id: "hid-1",
        deviceId: "dev-1",
        start: "2026-11-01T05:30:00.000Z",
        end: "2026-11-01T06:00:00.000Z",
        reason: "deleted" as const,
        linkedEntryId: null,
        sourceAnchors: [],
        createdAt: NOW_ISO,
      },
    ];
    const fieldOverrides = [
      {
        id: "ovr-1",
        deviceId: "dev-1",
        start: "2026-11-02T15:00:00.000Z",
        end: "2026-11-02T16:00:00.000Z",
        projectOverridden: false,
        projectId: null,
        categoryOverridden: true,
        categoryId: "cat-study",
        sourceAnchors: [],
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ];

    const observed = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "dev-1",
        reportingTimeZone: tz,
        start: bounds.start,
        end: bounds.end,
      },
      windowEvents,
      idleEvents,
      rules: RULES,
    });
    const edited = reconstructEditedTimeline({
      deviceId: "dev-1",
      observed,
      entries: [],
      hiddenSpans,
      fieldOverrides,
    });
    const dailyFacts = extractDailyRollupFactsFromChunk({
      dates: bounds.dates,
      reportingTimeZone: tz,
      watcherState: "ok",
      observed,
      edited,
      incompleteRanges: [],
    });

    for (const basis of ["edited", "observed"] as const) {
      for (const filter of [
        { projectId: null, categoryId: null },
        { projectId: UNASSIGNED_FILTER_VALUE, categoryId: null },
      ]) {
        const expected = computeActivityReport({
          basis,
          reportingTimeZone: tz,
          rangeStart: bounds.start,
          rangeEnd: bounds.end,
          rangeDurationMs: bounds.durationMs,
          observed,
          edited,
          projects: PROJECTS,
          categories: CATEGORIES,
          filter,
        });
        const rollup = assembleLongRangeRollup({
          basis,
          reportingTimeZone: tz,
          bounds,
          dailyFacts,
          deviceWindowWatcher: "present",
          projects: PROJECTS,
          categories: CATEGORIES,
          filter,
        });

        expect(rollup.totals).toEqual(expected.totals);
        expect(rollup.byDay[0]?.rangeDurationMs).toBe(25 * 60 * 60_000);
        if (basis === "edited") {
          expect(rollup.totals.hiddenMs).toBe(30 * 60_000);
        } else {
          expect(rollup.totals.hiddenMs).toBe(0);
        }
      }
    }

    // Missing window watcher -> coverageState "missing-watcher", state "missing-watcher"
    const missingWatcherRollup = assembleLongRangeRollup({
      basis: "observed",
      reportingTimeZone: tz,
      bounds,
      dailyFacts: dailyFacts.map((d) => ({ ...d, watcherState: "missing-watcher" })),
      deviceWindowWatcher: "missing",
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
    });
    expect(missingWatcherRollup.state).toBe("missing-watcher");
    expect(missingWatcherRollup.coverage.missingWatcherDays).toBe(2);
    expect(missingWatcherRollup.byDay.every((d) => d.coverageState === "missing-watcher")).toBe(true);

    // Unconfirmed-only day (unknownMs > 0, zero confirmed active/idle) -> "partial", never "complete"
    const unconfirmedDayRange = getLocalDayRange("2026-11-01", tz);
    const unconfirmedOnly = assembleLongRangeRollup({
      basis: "observed",
      reportingTimeZone: tz,
      bounds: getLocalCustomRange("2026-11-01", "2026-11-01", tz),
      dailyFacts: [
        {
          localDate: "2026-11-01",
          start: unconfirmedDayRange.start,
          end: unconfirmedDayRange.end,
          rangeDurationMs: unconfirmedDayRange.durationMs,
          watcherState: "ok",
          incompleteRanges: [],
          webIncompleteRanges: [],
          observed: { idleMs: 0, unknownMs: 45 * 60_000, hiddenMs: 0, cells: [] },
          edited: { idleMs: 0, unknownMs: 45 * 60_000, hiddenMs: 0, cells: [] },
        },
      ],
      deviceWindowWatcher: "present",
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
    });
    expect(unconfirmedOnly.byDay[0]?.coverageState).toBe("partial");
    expect(unconfirmedOnly.coverage.partialDays).toBe(1);
    expect(unconfirmedOnly.coverage.completeDays).toBe(0);
  });
});
