# Change: Explore app and site usage in a category treemap (#20)

## Why

Issue #20 asks Daysplice to let people compare tools (apps, foreground websites, and unattributed manual entries) within and across categories in a full-width nested treemap. Every tile must size by exact attributed duration, preserve stable category colors, reconcile parent category and global attribution totals without double counting even when the same app appears in multiple categories, group tiny tiles into an expandable sorted list, handle long names and narrow layouts cleanly, and provide full keyboard drill-down and table parity.

## What Changes

- **Pure domain category-to-tool hierarchy (`src/domain/reportHierarchy.ts`)**:
  - `buildCategoryTreemap`: partitions filtered active `ReportSourceInterval[]` into ordered Category parent nodes and nested App / Site / Unattributed leaf tiles keyed by composite `${categoryFilterValue}::${attributionKey}` so the same app or site appearing across multiple categories stays distinct per parent while reconciling to both each parent category total and each global attribution total.
  - Groups tiny leaf tiles (`index >= maxVisibleChildren` default `6` OR `durationMs / totalActiveMs < minTileShareRatio` default `0.025`, never collapsing a single tile or the top tile of a category) into a conserving `Other (N tools)` tile carrying its sorted `groupedChildren` list.
  - Keeps manual entries without an app explicitly labeled `Unattributed` (`attributionKind: "unattributed"`), reconciling every parent total to the exact millisecond (`sum(visibleChildren) === sum(allChildren) === parent.durationMs`, `sum(parents) === totalActiveMs`).
- **Full-width lazy ECharts Treemap & accessible table UI (`src/client/reports/`)**:
  - Extend `useManagedECharts.ts` with optional `onChartClick` for hierarchical chart nodes.
  - `EChartsCategoryTreemap.tsx`: lazy-loaded tree-shaken ECharts `TreemapChart` + `TooltipComponent` + `CanvasRenderer`, using each category's stable `--ds-color-*` token, crisp `upperLabel` category headers, truncated long tile labels, XSS-safe rich tooltips, and 2D-canvas fallback.
  - `CategoryTreemapSection.tsx`: full-width `"Which tools dominated each category?"` section with keyboard category zoom pills (`All categories` or any single category), expandable sorted remainder list for grouped `Other` tiny tiles, inline supporting-intervals inspector reusing `<ReportIntervalsTable />` (zero private titles/URLs/notes) with `Open in Day view` + `← Back to report` state restoration, and a keyboard-accessible nested table alternative with full total parity.
- **Tokens, design docs, and tests**: Add `--ds-report-treemap-height` to `src/client/styles/tokens.css`, update `docs/DESIGN.md`, and verify domain reconciliation, UI keyboard drill-down, long names, narrow layouts (1440/1024/390px), and synthetic screenshots.

## Impact

- Affected specs: `openspec/specs/reports/spec.md` (adds Category Treemap requirement & scenarios).
- Affected code: `src/domain/reportHierarchy.ts`, `src/domain/index.ts`, `src/client/styles/tokens.css`, `src/client/reports/` (`useManagedECharts.ts`, `EChartsCategoryTreemap.tsx`, `CategoryTreemapSection.tsx`, `ReportsWorkspace.tsx`, `ReportsWorkspace.module.css`), `docs/DESIGN.md`, and unit/UI/E2E tests.
- Reusable domain foundation for #21 (Sankey flow) to guarantee 100% total consistency between treemap and Sankey.
