import { describe, expect, it } from "vitest";
import {
  buildCategoryTreemap,
  buildReportSankeyFlow,
  computeActivityReport,
  computeSankeyHighlightSet,
  createDefaultGlobalCategories,
  getLocalWeekRange,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  SANKEY_OTHER_TOOL_NODE_ID,
  SANKEY_ROOT_NODE_ID,
  TREEMAP_OTHER_KEY,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";
import {
  afkEvt,
  buildEditedActivityReport,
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
    const rep = buildEditedActivityReport({
      query: { kind: "half-open-range", deviceId: device.deviceId, start: week.start, end: week.end, reportingTimeZone: dataset.reportingTimeZone },
      windowEvents,
      idleEvents,
      rules: STANDARD_TEST_CATEGORY_RULES,
      categories,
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

  it("builds conserving range -> category -> tool Sankey flows matching the treemap, merging repeated apps without double counting, keeping Unattributed & grouped Other flows, and resolving exact path highlights (#21)", () => {
    // 1) Empty range
    const empty = buildReportSankeyFlow({
      rangeLabel: "Selected week",
      intervals: [],
      categories,
    });
    expect(empty.totalActiveMs).toBe(0);
    expect(empty.nodes).toEqual([]);
    expect(empty.links).toEqual([]);

    // 2) Reference week: exact 100% parity with buildCategoryTreemap + Kirchhoff conservation
    const { dataset, device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const week = getLocalWeekRange("2026-03-09", dataset.reportingTimeZone);
    const rep = buildEditedActivityReport({
      query: { kind: "half-open-range", deviceId: device.deviceId, start: week.start, end: week.end, reportingTimeZone: dataset.reportingTimeZone },
      windowEvents,
      idleEvents,
      rules: STANDARD_TEST_CATEGORY_RULES,
      categories,
    });

    const treemap = buildCategoryTreemap({ intervals: rep.intervals, byCategory: rep.byCategory, categories });
    const sankey = buildReportSankeyFlow({
      rangeLabel: "Selected week",
      intervals: rep.intervals,
      byCategory: rep.byCategory,
      categories,
      maxVisibleTools: 5,
    });

    expect(sankey.totalActiveMs).toBe(treemap.totalActiveMs);
    expect(sankey.categoryNodes.map((n) => [n.categoryFilterValue, n.durationMs])).toEqual(
      treemap.categories.map((c) => [c.filterValue, c.durationMs]),
    );
    expect(sankey.toolNodes.reduce((acc, t) => acc + t.durationMs, 0)).toBe(treemap.totalActiveMs);

    // Every category node obeys Kirchhoff conservation: incoming === durationMs === outgoing
    for (const catNode of sankey.categoryNodes) {
      const incoming = sankey.links
        .filter((l) => l.targetId === catNode.id)
        .reduce((acc, l) => acc + l.durationMs, 0);
      const outgoing = sankey.links
        .filter((l) => l.sourceId === catNode.id)
        .reduce((acc, l) => acc + l.durationMs, 0);
      expect(incoming).toBe(catNode.durationMs);
      expect(outgoing).toBe(catNode.durationMs);
    }

    // Every tool node obeys incoming === durationMs
    for (const toolNode of sankey.toolNodes) {
      const incoming = sankey.categoryToToolLinks
        .filter((l) => l.targetId === toolNode.id)
        .reduce((acc, l) => acc + l.durationMs, 0);
      expect(incoming).toBe(toolNode.durationMs);
    }

    // Grouped Other exists when >5 tools and expands cleanly conserving totals
    expect(sankey.canToggleOther).toBe(true);
    expect(sankey.toolNodes.some((n) => n.id === SANKEY_OTHER_TOOL_NODE_ID)).toBe(true);
    const expanded = buildReportSankeyFlow({
      rangeLabel: "Selected week",
      intervals: rep.intervals,
      byCategory: rep.byCategory,
      categories,
      maxVisibleTools: 5,
      expandedOther: true,
    });
    expect(expanded.toolNodes.some((n) => n.id === SANKEY_OTHER_TOOL_NODE_ID)).toBe(false);
    expect(expanded.toolNodes.reduce((acc, t) => acc + t.durationMs, 0)).toBe(treemap.totalActiveMs);

    // Every expanded category->tool link reconciles 1:1 with the corresponding treemap leaf!
    for (const cat of treemap.categories) {
      for (const leaf of cat.allChildren) {
        const matched = expanded.categoryToToolLinks.find(
          (l) => l.sourceId === `cat:${cat.filterValue}` && l.targetId === `tool:${leaf.attributionKey}`,
        );
        expect(matched?.durationMs).toBe(leaf.durationMs);
      }
    }

    // Highlight sets for a category node and for the Other node
    const catHighlight = computeSankeyHighlightSet(sankey, sankey.categoryNodes[0]?.id ?? null);
    expect(catHighlight?.activeNodeIds.has(SANKEY_ROOT_NODE_ID)).toBe(true);
    expect(catHighlight?.activeLinkIds.size).toBeGreaterThanOrEqual(2);
    const otherHighlight = computeSankeyHighlightSet(sankey, SANKEY_OTHER_TOOL_NODE_ID);
    expect(otherHighlight?.activeNodeIds.has(SANKEY_OTHER_TOOL_NODE_ID)).toBe(true);
    expect(otherHighlight?.activeNodeIds.has(SANKEY_ROOT_NODE_ID)).toBe(true);

    // Single tail tool never collapses into Other (1 tool); Unattributed stays visible even when smaller than grouped tail tools!
    const singleTail = buildReportSankeyFlow({
      rangeLabel: "Selected week",
      intervals: rep.intervals,
      byCategory: rep.byCategory,
      categories,
      maxVisibleTools: expanded.toolNodes.length - 1,
    });
    expect(singleTail.canToggleOther).toBe(false);
    expect(singleTail.toolNodes.some((n) => n.id === SANKEY_OTHER_TOOL_NODE_ID)).toBe(false);

    // 3) Same app in two categories + Unattributed manual entry (smaller than tail tools!) + category named identically to an app (no DAG cycle!)
    const baseCat = categories[0];
    expect(baseCat).toBeDefined();
    if (baseCat === undefined) {
      return;
    }
    const sameNameCat = {
      ...baseCat,
      id: "cat-codestudio",
      name: "Code Studio",
    };
    const multiIntervals = [
      { id: "s1", selectionKey: "s1", kind: "active" as const, entryId: null, localDate: "2026-03-09", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:40:00.000Z", durationMs: 40 * 60_000, label: "Code Studio", attributionKind: "app" as const, attributionKey: "app:Code Studio", viaApp: null, projectId: null, categoryId: "cat-codestudio" },
      { id: "s2", selectionKey: "s2", kind: "active" as const, entryId: null, localDate: "2026-03-09", start: "2026-03-09T09:40:00.000Z", end: "2026-03-09T10:00:00.000Z", durationMs: 20 * 60_000, label: "Code Studio", attributionKind: "app" as const, attributionKey: "app:Code Studio", viaApp: null, projectId: null, categoryId: "cat-research" },
      { id: "s3", selectionKey: "s3", kind: "active" as const, entryId: null, localDate: "2026-03-09", start: "2026-03-09T10:00:00.000Z", end: "2026-03-09T10:15:00.000Z", durationMs: 15 * 60_000, label: "App B", attributionKind: "app" as const, attributionKey: "app:App B", viaApp: null, projectId: null, categoryId: "cat-research" },
      { id: "s4", selectionKey: "s4", kind: "active" as const, entryId: null, localDate: "2026-03-09", start: "2026-03-09T10:15:00.000Z", end: "2026-03-09T10:25:00.000Z", durationMs: 10 * 60_000, label: "App C", attributionKind: "app" as const, attributionKey: "app:App C", viaApp: null, projectId: null, categoryId: "cat-meeting" },
      { id: "s5", selectionKey: "s5", kind: "manual-entry" as const, entryId: "m1", localDate: "2026-03-09", start: "2026-03-09T10:25:00.000Z", end: "2026-03-09T10:30:00.000Z", durationMs: 5 * 60_000, label: "Planning", attributionKind: "unattributed" as const, attributionKey: "unattributed", viaApp: null, projectId: null, categoryId: "cat-meeting" },
    ];
    const multi = buildReportSankeyFlow({
      rangeLabel: "Selected day",
      intervals: multiIntervals,
      categories: [...categories, sameNameCat],
      maxVisibleTools: 2, // 1 named + Unattributed + Other(App B, App C) -> Unattributed stays visible even though 5m < 10m!
    });
    const codeCat = multi.categoryNodes.find((n) => n.categoryId === "cat-codestudio");
    const codeTool = multi.toolNodes.find((n) => n.attributionKey === "app:Code Studio");
    const unattrTool = multi.toolNodes.find((n) => n.attributionKey === "unattributed");
    expect(codeCat?.id).toBe("cat:cat-codestudio");
    expect(codeTool?.id).toBe("tool:app:Code Studio");
    expect(codeCat?.id).not.toBe(codeTool?.id);
    expect(codeTool?.durationMs).toBe(60 * 60_000);
    expect(unattrTool?.durationMs).toBe(5 * 60_000);
    // Per-category link to Other uses that category's own grouped count (Meeting feeds only 1 of the 2 tail tools!)
    const meetingOtherLink = multi.categoryToToolLinks.find(
      (l) => l.sourceId === "cat:cat-meeting" && l.targetId === SANKEY_OTHER_TOOL_NODE_ID,
    );
    expect(meetingOtherLink?.targetLabel).toBe("Other (1 tool)");

    // Highlighting tool:app:Code Studio highlights root + BOTH feeding categories + all 4 connecting links
    const toolHighlight = computeSankeyHighlightSet(multi, "tool:app:Code Studio");
    expect(toolHighlight?.activeNodeIds.has(SANKEY_ROOT_NODE_ID)).toBe(true);
    expect(toolHighlight?.activeNodeIds.has("cat:cat-codestudio")).toBe(true);
    expect(toolHighlight?.activeNodeIds.has("cat:cat-research")).toBe(true);
    expect(toolHighlight?.activeNodeIds.has("cat:cat-meeting")).toBe(false);
    expect(toolHighlight?.activeLinkIds.size).toBe(4);

    // Highlighting a single link highlights ONLY that range -> category -> tool path (3 nodes, 2 links)
    const linkHighlight = computeSankeyHighlightSet(multi, "link:cat:cat-research->tool:app:Code Studio");
    expect(linkHighlight?.activeNodeIds.size).toBe(3);
    expect(linkHighlight?.activeLinkIds.size).toBe(2);

    // Highlighting range -> category link includes downstream tools too
    const rootCatHighlight = computeSankeyHighlightSet(multi, `link:${SANKEY_ROOT_NODE_ID}->cat:cat-research`);
    expect(rootCatHighlight?.activeNodeIds.has("tool:app:Code Studio")).toBe(true);
    expect(rootCatHighlight?.activeNodeIds.has(SANKEY_OTHER_TOOL_NODE_ID)).toBe(true);
  });
});
