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
  type HiddenTimelineSpan,
  type ObservedIdleEventInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
  type Project,
  type ResolvedLongRangeBounds,
  type SavedTimelineEntry,
  type SpanFieldOverride,
  type TimelineOrganizationFilter,
} from "../../src/domain/index.ts";

const NOW_ISO = "2026-03-01T00:00:00.000Z";
const PROJECTS: readonly Project[] = [
  { id: "proj-atlas", name: "Atlas", color: "teal", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
  { id: "proj-orbit", name: "Orbit", color: "indigo", archivedAt: null, createdAt: NOW_ISO, updatedAt: NOW_ISO },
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

function winEvt(id: string, app: string, title: string, start: string, end: string): ObservedWindowEventInput {
  return { eventId: id, bucketId: "b-win", deviceId: "dev-1", app, title, start, end };
}

function afkEvt(id: string, status: "afk" | "not-afk", start: string, end: string): ObservedIdleEventInput {
  return { eventId: id, bucketId: "b-afk", deviceId: "dev-1", status, start, end };
}

function assertRollupMatchesReport(params: {
  readonly tz: string;
  readonly bounds: ResolvedLongRangeBounds;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly webEvents?: readonly ObservedWebEventInput[];
  readonly entries?: readonly SavedTimelineEntry[];
  readonly hiddenSpans?: readonly HiddenTimelineSpan[];
  readonly fieldOverrides?: readonly SpanFieldOverride[];
  readonly chunks: readonly (readonly string[])[];
  readonly filters: readonly TimelineOrganizationFilter[];
}) {
  const fullObserved = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: "dev-1",
      reportingTimeZone: params.tz,
      start: params.bounds.start,
      end: params.bounds.end,
    },
    windowEvents: params.windowEvents,
    idleEvents: params.idleEvents,
    ...(params.webEvents !== undefined ? { webEvents: params.webEvents } : {}),
    rules: RULES,
  });
  const fullEdited = reconstructEditedTimeline({
    deviceId: "dev-1",
    observed: fullObserved,
    entries: params.entries ?? [],
    hiddenSpans: params.hiddenSpans ?? [],
    fieldOverrides: params.fieldOverrides ?? [],
  });

  const dailyFacts: DailyRollupFacts[] = [];
  for (const chunkDates of params.chunks) {
    const first = chunkDates[0];
    const last = chunkDates[chunkDates.length - 1];
    if (first === undefined || last === undefined) continue;
    const chunkObserved = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "dev-1",
        reportingTimeZone: params.tz,
        start: getLocalDayRange(first, params.tz).start,
        end: getLocalDayRange(last, params.tz).end,
      },
      windowEvents: params.windowEvents,
      idleEvents: params.idleEvents,
      ...(params.webEvents !== undefined ? { webEvents: params.webEvents } : {}),
      rules: RULES,
    });
    const chunkEdited = reconstructEditedTimeline({
      deviceId: "dev-1",
      observed: chunkObserved,
      entries: params.entries ?? [],
      hiddenSpans: params.hiddenSpans ?? [],
      fieldOverrides: params.fieldOverrides ?? [],
    });
    dailyFacts.push(
      ...extractDailyRollupFactsFromChunk({
        dates: chunkDates,
        reportingTimeZone: params.tz,
        watcherState: "ok",
        observed: chunkObserved,
        edited: chunkEdited,
        incompleteRanges: [],
      }),
    );
  }

  for (const basis of ["edited", "observed"] as const) {
    for (const filter of params.filters) {
      const expected = computeActivityReport({
        basis,
        reportingTimeZone: params.tz,
        rangeStart: params.bounds.start,
        rangeEnd: params.bounds.end,
        rangeDurationMs: params.bounds.durationMs,
        observed: fullObserved,
        edited: fullEdited,
        projects: PROJECTS,
        categories: CATEGORIES,
        filter,
      });
      const rollup = assembleLongRangeRollup({
        basis,
        reportingTimeZone: params.tz,
        bounds: params.bounds,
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
      expect(rollup.byWeek.reduce((s, w) => s + w.filteredActiveMs, 0)).toBe(rollup.totals.filteredActiveMs);
      expect(rollup.byMonth.reduce((s, m) => s + m.filteredActiveMs, 0)).toBe(rollup.totals.filteredActiveMs);
    }
  }

  return dailyFacts;
}

describe("long-range rollup extraction and assembly", () => {
  it("matches computeActivityReport across spring-forward 23h DST, midnight crossings, website attribution, and privacy omission", () => {
    const tz = "America/New_York";
    const bounds = getLocalCustomRange("2026-03-07", "2026-03-10", tz);
    const dailyFacts = assertRollupMatchesReport({
      tz,
      bounds,
      windowEvents: [
        winEvt("w1", "Code Studio", "SECRET-WINDOW-TITLE-NEVER-LEAK", "2026-03-08T04:30:00.000Z", "2026-03-08T05:30:00.000Z"),
        winEvt("w2", "Google Chrome", "Private Docs Tab", "2026-03-08T06:30:00.000Z", "2026-03-08T07:30:00.000Z"),
        winEvt("w3", "Sketch Pad", "Confidential sketch", "2026-03-10T14:00:00.000Z", "2026-03-10T15:00:00.000Z"),
      ],
      idleEvents: [
        afkEvt("a1", "not-afk", "2026-03-08T04:30:00.000Z", "2026-03-08T07:30:00.000Z"),
        afkEvt("a2", "afk", "2026-03-08T15:00:00.000Z", "2026-03-08T15:45:00.000Z"),
        afkEvt("a3", "not-afk", "2026-03-10T14:00:00.000Z", "2026-03-10T15:00:00.000Z"),
      ],
      webEvents: [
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
      ],
      entries: [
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
      ],
      chunks: [
        ["2026-03-07", "2026-03-08"],
        ["2026-03-09", "2026-03-10"],
      ],
      filters: [
        { projectId: null, categoryId: null },
        { projectId: "proj-atlas", categoryId: null },
        { projectId: null, categoryId: UNASSIGNED_FILTER_VALUE },
      ],
    });

    const serialized = JSON.stringify(dailyFacts);
    for (const secret of ["SECRET-WINDOW-TITLE-NEVER-LEAK", "SECRET-PRIVATE-NOTE", "SECRET-MANUAL-LABEL", "secret=1", "/private/path"]) {
      expect(serialized).not.toContain(secret);
    }

    const rollup = assembleLongRangeRollup({
      basis: "edited",
      reportingTimeZone: tz,
      bounds,
      dailyFacts,
      deviceWindowWatcher: "present",
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
    });
    expect(rollup.byAttribution.find((r) => r.key === "site:docs.example")?.viaApps).toEqual(["Google Chrome"]);
    expect(rollup.byAttribution.find((r) => r.key === "app:Google Chrome")).toBeUndefined();
    expect(rollup.byDay.find((d) => d.localDate === "2026-03-08")?.rangeDurationMs).toBe(23 * 60 * 60_000);
    expect(rollup.byDay.find((d) => d.localDate === "2026-03-09")?.coverageState).toBe("empty");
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

    const rollup = assembleLongRangeRollup({
      basis: "edited",
      reportingTimeZone: "UTC",
      bounds,
      dailyFacts: [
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
          webIncompleteRanges: [
            {
              bucketId: "b-web",
              start: "2026-03-01T10:00:00.000Z",
              end: "2026-03-01T10:30:00.000Z",
              reason: "limit-saturated",
            },
            {
              bucketId: "b-web",
              start: "2026-03-01T10:30:00.000Z",
              end: "2026-03-01T11:00:00.000Z",
              reason: "limit-saturated",
            },
          ],
          observed: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells: cells.slice(0, 8) },
          edited: { idleMs: 0, unknownMs: 0, hiddenMs: 0, cells },
        },
      ],
      deviceWindowWatcher: "present",
      projects: PROJECTS,
      categories: CATEGORIES,
      filter: { projectId: null, categoryId: null },
      maxAttributionRows: 4,
    });

    expect(rollup.byAttribution).toHaveLength(4);
    expect(rollup.byAttribution.some((r) => r.kind === "unattributed")).toBe(true);
    expect(rollup.otherAttribution.itemCount).toBe(5);
    expect(
      rollup.byAttribution.reduce((s, r) => s + r.durationMs, 0) + rollup.otherAttribution.durationMs,
    ).toBe(rollup.totals.filteredActiveMs);
    expect(rollup.truncated).toBe(true);
    expect(rollup.coverage.partialDays).toBe(1);
    expect(rollup.byDay[0]?.coverageState).toBe("partial");
    expect(rollup.webIncompleteRanges).toEqual([
      {
        bucketId: "b-web",
        start: "2026-03-01T10:00:00.000Z",
        end: "2026-03-01T11:00:00.000Z",
        reason: "limit-saturated",
      },
    ]);
  });

  it("matches computeActivityReport across fall-back 25h DST, hidden spans, field overrides, __unassigned__ project filter, and missing-watcher / unconfirmed-only coverage", () => {
    const tz = "America/New_York";
    const bounds = getLocalCustomRange("2026-11-01", "2026-11-02", tz);
    const dailyFacts = assertRollupMatchesReport({
      tz,
      bounds,
      windowEvents: [
        winEvt("fb-1", "Code Studio", "Fall-back work", "2026-11-01T05:30:00.000Z", "2026-11-01T07:30:00.000Z"),
        winEvt("fb-2", "Sketch Pad", "Unassigned work", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"),
      ],
      idleEvents: [
        afkEvt("fb-a1", "not-afk", "2026-11-01T05:30:00.000Z", "2026-11-01T07:30:00.000Z"),
        afkEvt("fb-a2", "not-afk", "2026-11-02T15:00:00.000Z", "2026-11-02T16:00:00.000Z"),
      ],
      hiddenSpans: [
        {
          id: "hid-1",
          deviceId: "dev-1",
          start: "2026-11-01T05:30:00.000Z",
          end: "2026-11-01T06:00:00.000Z",
          reason: "deleted",
          linkedEntryId: null,
          sourceAnchors: [],
          createdAt: NOW_ISO,
        },
      ],
      fieldOverrides: [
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
      ],
      chunks: [["2026-11-01", "2026-11-02"]],
      filters: [
        { projectId: null, categoryId: null },
        { projectId: UNASSIGNED_FILTER_VALUE, categoryId: null },
      ],
    });

    expect(dailyFacts[0]?.rangeDurationMs).toBe(25 * 60 * 60_000);
    expect(dailyFacts[0]?.edited.hiddenMs).toBe(30 * 60_000);
    expect(dailyFacts[0]?.observed.hiddenMs).toBe(0);

    // Missing window watcher -> "missing-watcher"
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

    // Unconfirmed-only day (unknownMs > 0, zero confirmed active/idle) -> "partial"
    const dayRange = getLocalDayRange("2026-11-01", tz);
    const unconfirmedOnly = assembleLongRangeRollup({
      basis: "observed",
      reportingTimeZone: tz,
      bounds: getLocalCustomRange("2026-11-01", "2026-11-01", tz),
      dailyFacts: [
        {
          localDate: "2026-11-01",
          start: dayRange.start,
          end: dayRange.end,
          rangeDurationMs: dayRange.durationMs,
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
