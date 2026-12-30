import { describe, expect, it } from "vitest";
import {
  checkMergeCompatibility,
  computeFilteredActiveDurationMs,
  createDefaultGlobalCategories,
  matchesOrganizationFilter,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  summarizeCategoryBreakdown,
  UNASSIGNED_FILTER_VALUE,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../src/domain/index.ts";

describe("projects, reusable global categories, and Edited-only span field overrides (#13)", () => {
  const baseObserved = reconstructObservedTimeline({
    query: {
      kind: "local-day",
      deviceId: "workstation-alpha",
      reportingTimeZone: "America/New_York",
      localDate: "2026-03-09",
    },
    windowEvents: [
      {
        eventId: "win:1",
        bucketId: "aw-watcher-window_workstation-alpha",
        deviceId: "workstation-alpha",
        app: "Code Studio",
        title: "Atlas - app.ts",
        start: "2026-03-09T13:00:00.000Z", // 09:00 EDT
        end: "2026-03-09T14:00:00.000Z", // 10:00 EDT (1h)
      },
    ],
    idleEvents: [
      {
        eventId: "afk:1",
        bucketId: "aw-watcher-afk_workstation-alpha",
        deviceId: "workstation-alpha",
        status: "not-afk",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T14:00:00.000Z",
      },
    ],
  });

  it("applies captured span field overrides only in Edited without creating manual entries and splits same-app cards when fields change", () => {
    const overrides: SpanFieldOverride[] = [
      {
        id: "ovr-proj",
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T14:00:00.000Z",
        projectOverridden: true,
        projectId: "proj-atlas",
        categoryOverridden: false,
        categoryId: null,
        sourceAnchors: [],
        createdAt: "2026-03-09T15:00:00.000Z",
        updatedAt: "2026-03-09T15:00:00.000Z",
      },
      {
        id: "ovr-cat",
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:45:00.000Z",
        projectOverridden: false,
        projectId: null,
        categoryOverridden: true,
        categoryId: "cat-meeting",
        sourceAnchors: [],
        createdAt: "2026-03-09T15:05:00.000Z",
        updatedAt: "2026-03-09T15:05:00.000Z",
      },
    ];

    const edited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: baseObserved,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: overrides,
    });

    // Zero manual entries created; observedActiveMs stays full 1h!
    expect(edited.totals.manualEntryMs).toBe(0);
    expect(edited.totals.observedActiveMs).toBe(3_600_000);
    expect(edited.totals.activeMs).toBe(3_600_000);

    // Adjacent same-app Code Studio splits into 3 spans because category changes at 09:15 and 09:45!
    expect(edited.spans).toHaveLength(3);
    expect(edited.spans[0]).toMatchObject({
      kind: "active",
      app: "Code Studio",
      durationMs: 900_000,
      projectId: "proj-atlas",
      projectSource: "manual",
      fieldOverrideIds: ["ovr-proj"],
    });
    expect(edited.spans[1]).toMatchObject({
      kind: "active",
      app: "Code Studio",
      durationMs: 1_800_000,
      projectId: "proj-atlas",
      projectSource: "manual",
      categoryId: "cat-meeting",
      categorySource: "manual",
      fieldOverrideIds: ["ovr-cat", "ovr-proj"],
    });
    expect(edited.spans[2]).toMatchObject({
      kind: "active",
      app: "Code Studio",
      durationMs: 900_000,
      projectId: "proj-atlas",
      projectSource: "manual",
      fieldOverrideIds: ["ovr-proj"],
    });

    // Observed spans remain strictly untouched / automatic-only!
    expect(baseObserved.spans).toHaveLength(1);
    const observedFirst = baseObserved.spans[0];
    expect(observedFirst?.kind).toBe("active");
    if (observedFirst?.kind === "active") {
      expect(observedFirst.projectId).toBeUndefined();
      expect(observedFirst.categoryId).toBeUndefined();
      expect(observedFirst.fieldOverrideIds).toBeUndefined();
    }
  });

  it("supports reusing one global Meeting category across two projects and an unassigned entry, filters accurately, and summarizes category totals", () => {
    const entries: SavedTimelineEntry[] = [
      {
        id: "e-atlas",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Atlas standup",
        note: "",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:15:00.000Z",
        projectId: "proj-atlas",
        categoryId: "cat-meeting",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-09T15:00:00.000Z",
        updatedAt: "2026-03-09T15:00:00.000Z",
      },
      {
        id: "e-orbit",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Orbit kickoff",
        note: "",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
        projectId: "proj-orbit",
        categoryId: "cat-meeting",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-09T15:00:00.000Z",
        updatedAt: "2026-03-09T15:00:00.000Z",
      },
      {
        id: "e-unassigned",
        deviceId: "workstation-alpha",
        kind: "manual",
        label: "Team townhall",
        note: "",
        start: "2026-03-09T13:30:00.000Z",
        end: "2026-03-09T13:45:00.000Z",
        projectId: null,
        categoryId: "cat-meeting",
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: "2026-03-09T15:00:00.000Z",
        updatedAt: "2026-03-09T15:00:00.000Z",
      },
    ];

    const edited = reconstructEditedTimeline({
      deviceId: "workstation-alpha",
      observed: baseObserved,
      entries,
      hiddenSpans: [],
    });

    // Category filter: Meeting matches all 3 entries (45m), NOT the remaining 15m unassigned Code Studio!
    expect(
      computeFilteredActiveDurationMs(edited.spans, {
        projectId: null,
        categoryId: "cat-meeting",
      }),
    ).toBe(45 * 60_000);

    // Combined filter: Orbit + Meeting matches only 15m!
    expect(
      computeFilteredActiveDurationMs(edited.spans, {
        projectId: "proj-orbit",
        categoryId: "cat-meeting",
      }),
    ).toBe(15 * 60_000);

    // Unassigned project + Meeting matches only Team townhall (15m)!
    expect(
      computeFilteredActiveDurationMs(edited.spans, {
        projectId: UNASSIGNED_FILTER_VALUE,
        categoryId: "cat-meeting",
      }),
    ).toBe(15 * 60_000);

    // Unassigned category matches only the 15m remaining Code Studio active slice!
    expect(
      computeFilteredActiveDurationMs(edited.spans, {
        projectId: null,
        categoryId: UNASSIGNED_FILTER_VALUE,
      }),
    ).toBe(15 * 60_000);

    const categories = createDefaultGlobalCategories();
    const breakdown = summarizeCategoryBreakdown(edited.spans, categories);
    expect(breakdown).toEqual([
      {
        categoryId: "cat-meeting",
        name: "Meeting",
        color: "rose",
        archived: false,
        durationMs: 45 * 60_000,
        percent: 75,
      },
      {
        categoryId: null,
        name: "Unassigned",
        color: "slate",
        archived: false,
        durationMs: 15 * 60_000,
        percent: 25,
      },
    ]);

    // Merging entries with differing project or category is rejected cleanly
    const firstEntry = entries[0];
    const secondEntry = entries[1];
    expect(firstEntry).toBeDefined();
    expect(secondEntry).toBeDefined();
    if (firstEntry !== undefined && secondEntry !== undefined) {
      const mergeDiffProject = checkMergeCompatibility(
        { ...firstEntry, label: "Same" },
        { ...secondEntry, label: "Same" },
        entries,
      );
      expect(mergeDiffProject.ok).toBe(false);
      if (!mergeDiffProject.ok) {
        expect(mergeDiffProject.reasons.join(" ")).toMatch(/different projects/i);
      }
    }

    // Idle spans do not match an active filter
    expect(
      matchesOrganizationFilter(
        {
          kind: "idle",
          start: "2026-03-09T14:00:00.000Z",
          end: "2026-03-09T14:15:00.000Z",
          durationMs: 900_000,
          continuesBefore: false,
          continuesAfter: false,
          sourceEventIds: ["afk:2"],
        },
        { projectId: UNASSIGNED_FILTER_VALUE, categoryId: null },
      ),
    ).toBe(false);
  });
});
