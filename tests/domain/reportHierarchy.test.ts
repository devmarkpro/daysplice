import { describe, expect, it } from "vitest";
import {
  buildCategoryTreemap,
  computeActivityReport,
  createDefaultGlobalCategories,
  getLocalWeekRange,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  TREEMAP_OTHER_KEY,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";
import {
  afkEvt,
  loadDenseWeekWorkstationAlpha,
  STANDARD_TEST_CATEGORY_RULES,
  winEvt,
} from "../helpers/reportFixtures.ts";

const categories = createDefaultGlobalCategories();

describe("domain category app and site treemap hierarchy (#20)", () => {
  it("handles the same app across multiple categories, foreground websites without browser double counting, and Unattributed manual entries while reconciling every parent and global total", () => {
    const query = {
      kind: "local-day" as const,
      deviceId: "work-mac",
      localDate: "2026-03-09",
      reportingTimeZone: "UTC",
    };

    // 09:00-09:40 Code Studio (Development via title "Atlas")
    // 09:40-10:00 Code Studio (Research via title "Spike") -> SAME APP in two categories!
    // 10:00-10:30 Google Chrome visiting docs.example.test (Research via web rule -> site replaces browser!)
    // 10:30-10:50 Manual entry "Design sync" (Meeting, no app -> Unattributed!)
    const observed = reconstructObservedTimeline({
      query,
      windowEvents: [
        winEvt("w1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:40:00.000Z", "Code Studio", { title: "Atlas" }),
        winEvt("w2", "2026-03-09T09:40:00.000Z", "2026-03-09T10:00:00.000Z", "Code Studio", { title: "Spike" }),
        winEvt("w3", "2026-03-09T10:00:00.000Z", "2026-03-09T10:30:00.000Z", "Google Chrome", { title: "Docs" }),
      ],
      idleEvents: [
        afkEvt("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:30:00.000Z"),
      ],
      webEvents: [
        {
          bucketId: "web",
          eventId: "web1",
          deviceId: "work-mac",
          browserFamily: "chrome",
          start: "2026-03-09T10:00:00.000Z",
          end: "2026-03-09T10:30:00.000Z",
          url: "https://docs.example.test/api?token=secret#frag",
          incognito: false,
        },
      ],
      rules: [
        {
          id: "r1",
          name: "Atlas Dev",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "title", operator: "contains", value: "Atlas" }],
          projectId: null,
          categoryId: "cat-development",
        },
        {
          id: "r2",
          name: "Spike & Docs Research",
          enabled: true,
          priority: 1,
          matchMode: "any",
          conditions: [
            { field: "title", operator: "contains", value: "Spike" },
            { field: "site", operator: "equals", value: "docs.example.test" },
          ],
          projectId: null,
          categoryId: "cat-research",
        },
      ],
    });

    const manualMeeting: SavedTimelineEntry = {
      id: "m-1",
      deviceId: "work-mac",
      kind: "manual",
      start: "2026-03-09T10:30:00.000Z",
      end: "2026-03-09T10:50:00.000Z",
      label: "Design sync",
      note: "Confidential note",
      projectId: null,
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T12:00:00.000Z",
      updatedAt: "2026-03-09T12:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [manualMeeting],
      hiddenSpans: [],
      fieldOverrides: [],
    });

    const report = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "UTC",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects: [],
      categories,
      filter: { projectId: null, categoryId: null },
    });

    const treemap = buildCategoryTreemap({
      intervals: report.intervals,
      byCategory: report.byCategory,
      categories,
    });

    expect(treemap.totalActiveMs).toBe(report.totals.filteredActiveMs);
    expect(treemap.categories.reduce((acc, c) => acc + c.durationMs, 0)).toBe(
      report.totals.filteredActiveMs,
    );

    // Every parent category reconciles to its allChildren and visibleChildren
    for (const cat of treemap.categories) {
      expect(cat.allChildren.reduce((acc, ch) => acc + ch.durationMs, 0)).toBe(cat.durationMs);
      expect(cat.visibleChildren.reduce((acc, ch) => acc + ch.durationMs, 0)).toBe(cat.durationMs);
    }

    // Same app (Code Studio) appears separately in Development (40m) and Research (20m) with unique keys!
    const dev = treemap.categories.find((c) => c.categoryId === "cat-development");
    const res = treemap.categories.find((c) => c.categoryId === "cat-research");
    const meet = treemap.categories.find((c) => c.categoryId === "cat-meeting");
    expect(dev?.durationMs).toBe(40 * 60_000);
    expect(res?.durationMs).toBe(50 * 60_000);
    expect(meet?.durationMs).toBe(20 * 60_000);

    const devCode = dev?.allChildren.find((ch) => ch.label === "Code Studio");
    const resCode = res?.allChildren.find((ch) => ch.label === "Code Studio");
    const resDocs = res?.allChildren.find((ch) => ch.label === "docs.example.test");
    expect(devCode?.tileKey).toBe("cat-development::app:Code Studio");
    expect(resCode?.tileKey).toBe("cat-research::app:Code Studio");
    expect(devCode?.durationMs).toBe(40 * 60_000);
    expect(resCode?.durationMs).toBe(20 * 60_000);
    expect(resDocs?.attributionKind).toBe("site");
    expect(resDocs?.viaApps).toEqual(["Google Chrome"]);
    // Zero Google Chrome app double counting!
    expect(res?.allChildren.some((ch) => ch.label === "Google Chrome")).toBe(false);

    // Manual entry without an app lands in Unattributed inside Meeting
    const meetUnattr = meet?.allChildren.find((ch) => ch.attributionKind === "unattributed");
    expect(meetUnattr?.label).toBe("Unattributed");
    expect(meetUnattr?.durationMs).toBe(20 * 60_000);

    // Global attribution reconciliation: sum of leaves for each attributionKey === report.byAttribution!
    const globalLeafSums = new Map<string, number>();
    for (const cat of treemap.categories) {
      for (const leaf of cat.allChildren) {
        globalLeafSums.set(leaf.attributionKey, (globalLeafSums.get(leaf.attributionKey) ?? 0) + leaf.durationMs);
      }
    }
    for (const attrRow of report.byAttribution) {
      expect(globalLeafSums.get(attrRow.key)).toBe(attrRow.durationMs);
    }
  });

  it("groups tiny tiles into an expandable sorted Other group without ever collapsing a single item, supports category zoom, long names, empty ranges, and reference-week reconciliation", () => {
    // 1) Empty range
    const empty = buildCategoryTreemap({ intervals: [], categories });
    expect(empty.totalActiveMs).toBe(0);
    expect(empty.categories).toEqual([]);

    // 2) Dense category with 1 big app (90m) + 4 consecutive tiny apps (120s, 90s, 60s, 30s) -> Other (4 tools) = 5m!
    let cursorMs = Date.parse("2026-03-09T10:30:00.000Z");
    const denseIntervals = [
      {
        id: "i0",
        selectionKey: "s0",
        kind: "active" as const,
        entryId: null,
        localDate: "2026-03-09",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:30:00.000Z",
        durationMs: 90 * 60_000,
        label: "Code Studio",
        attributionKind: "app" as const,
        attributionKey: "app:Code Studio",
        viaApp: null,
        projectId: null,
        categoryId: "cat-development",
      },
      ...[4, 3, 2, 1].map((halfMins, idx) => {
        const durationMs = halfMins * 30_000;
        const start = new Date(cursorMs).toISOString();
        cursorMs += durationMs;
        const end = new Date(cursorMs).toISOString();
        return {
          id: `t-${String(idx)}`,
          selectionKey: `st-${String(idx)}`,
          kind: "active" as const,
          entryId: null,
          localDate: "2026-03-09",
          start,
          end,
          durationMs,
          label: `very-long-subdomain-${String(idx)}.internal.engineering-tools.example.test`,
          attributionKind: "site" as const,
          attributionKey: `site:very-long-subdomain-${String(idx)}.internal.engineering-tools.example.test`,
          viaApp: "Google Chrome",
          projectId: null,
          categoryId: "cat-development",
        };
      }),
    ];

    const grouped = buildCategoryTreemap({ intervals: denseIntervals, categories });
    const devNode = grouped.categories[0];
    expect(devNode?.otherGroup?.attributionKey).toBe(TREEMAP_OTHER_KEY);
    expect(devNode?.otherGroup?.groupedCount).toBe(4);
    expect(devNode?.otherGroup?.durationMs).toBe(5 * 60_000);
    // Grouped remainder is strictly sorted descending by duration
    expect(devNode?.otherGroup?.groupedChildren.map((c) => c.durationMs)).toEqual([
      120_000, 90_000, 60_000, 30_000,
    ]);
    expect(devNode?.visibleChildren.reduce((acc, ch) => acc + ch.durationMs, 0)).toBe(
      devNode?.durationMs,
    );

    // Single tiny child is NEVER collapsed into "Other (1 tool)"
    const singleTiny = buildCategoryTreemap({
      intervals: denseIntervals.slice(0, 2),
      categories,
    });
    expect(singleTiny.categories[0]?.otherGroup).toBeNull();
    expect(singleTiny.categories[0]?.visibleChildren).toHaveLength(2);

    // 3) Reference week reconciliation + focused category zoom
    const { dataset, device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);
    const observed = reconstructObservedTimeline({
      query: { kind: "half-open-range", deviceId: device.deviceId, start: week.start, end: week.end, reportingTimeZone: dataset.reportingTimeZone },
      windowEvents,
      idleEvents,
      rules: STANDARD_TEST_CATEGORY_RULES,
    });
    const edited = reconstructEditedTimeline({ deviceId: device.deviceId, observed, entries: [], hiddenSpans: [], fieldOverrides: [] });
    const rep = computeActivityReport({
      basis: "edited",
      reportingTimeZone: dataset.reportingTimeZone,
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects: [],
      categories,
      filter: { projectId: null, categoryId: null },
    });
    const refMap = buildCategoryTreemap({
      intervals: rep.intervals,
      byCategory: rep.byCategory,
      categories,
      focusedCategoryFilterValue: "cat-development",
    });
    expect(refMap.totalActiveMs).toBe(rep.totals.filteredActiveMs);
    expect(refMap.visibleCategories).toHaveLength(1);
    expect(refMap.visibleCategories[0]?.filterValue).toBe("cat-development");
    expect(refMap.scopeTotalMs).toBe(refMap.visibleCategories[0]?.durationMs);

    // 4) Archived category label (no double suffix), zero-duration skip, Unassigned category, and deterministic app/site same-label tie-break
    const firstCat = categories[0];
    expect(firstCat).toBeDefined();
    if (firstCat === undefined) {
      return;
    }
    const archivedCat = {
      ...firstCat,
      id: "cat-arch",
      name: "Legacy Ops",
      archivedAt: "2026-03-01T00:00:00.000Z",
    };
    const edgeMap = buildCategoryTreemap({
      categories: [...categories, archivedCat],
      intervals: [
        { id: "z0", selectionKey: "z0", kind: "active", entryId: null, localDate: "2026-03-09", start: "2026-03-09T08:00:00.000Z", end: "2026-03-09T08:00:00.000Z", durationMs: 0, label: "Zero", attributionKind: "app", attributionKey: "app:Zero", viaApp: null, projectId: null, categoryId: "cat-arch" },
        { id: "e1", selectionKey: "e1", kind: "active", entryId: null, localDate: "2026-03-09", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:15:00.000Z", durationMs: 15 * 60_000, label: "same.test", attributionKind: "site", attributionKey: "site:same.test", viaApp: "Chrome", projectId: null, categoryId: "cat-arch" },
        { id: "e2", selectionKey: "e2", kind: "active", entryId: null, localDate: "2026-03-09", start: "2026-03-09T09:15:00.000Z", end: "2026-03-09T09:30:00.000Z", durationMs: 15 * 60_000, label: "same.test", attributionKind: "app", attributionKey: "app:same.test", viaApp: null, projectId: null, categoryId: "cat-arch" },
        { id: "e3", selectionKey: "e3", kind: "active", entryId: null, localDate: "2026-03-09", start: "2026-03-09T09:30:00.000Z", end: "2026-03-09T09:45:00.000Z", durationMs: 15 * 60_000, label: "Notes", attributionKind: "app", attributionKey: "app:Notes", viaApp: null, projectId: null, categoryId: null },
      ],
    });
    const archNode = edgeMap.categories.find((c) => c.categoryId === "cat-arch");
    const unassNode = edgeMap.categories.find((c) => c.categoryId === null);
    expect(archNode?.name).toBe("Legacy Ops (Archived)");
    expect(archNode?.allChildren.map((ch) => ch.attributionKind)).toEqual(["app", "site"]);
    expect(unassNode?.name).toBe("Unassigned");
    expect(unassNode?.durationMs).toBe(15 * 60_000);
  });
});
