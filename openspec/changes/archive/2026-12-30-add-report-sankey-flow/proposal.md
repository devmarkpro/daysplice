# Change: Trace time from the week through categories to tools in a Sankey flow (#21)

## Why

Issue #21 asks Daysplice to let people trace how filtered active time flows from the selected range through categories to apps, foreground websites, and unattributed manual entries in an interactive Sankey diagram. The diagram must highlight any single path (category, tool, or category→tool link) while keeping surrounding flows legible, preserve unattributed and grouped `Other` flows, conserve exact totals without double counting, reconcile 100% with the Category Treemap (#20), handle dense labels and empty ranges cleanly, and offer keyboard drill-down plus a semantic flow table.

## What Changes

- **Pure domain Sankey flow model (`buildReportSankeyFlow` in `src/domain/reportHierarchy.ts`)**:
  - Builds directly from `buildCategoryTreemap` so every category total and tool total matches the Treemap to the exact millisecond.
  - Produces 3-column flow nodes (`range:root` → `cat:<filterValue>` → `tool:<attributionKey>`), merging repeated apps/sites across categories into one right-column tool node with separate incoming links from each category (zero double counting).
  - Keeps `Unattributed` visible as its own right-column node whenever `unattributedMs > 0` and groups dense right-column tool tails (`> maxVisibleTools` default `8`, only when `>= 2` tail tools exist) into an expandable `Other (N tools)` node with merged category→Other links.
  - Exports pure path-highlighting helper (`computeSankeyHighlightSet`) returning the exact connected node IDs and link IDs for any selected category, tool, or link.
- **Full-width lazy ECharts Sankey & accessible flow table UI (`src/client/reports/`)**:
  - `EChartsSankeyFlow.tsx`: lazy-loaded tree-shaken ECharts `SankeyChart` + `TooltipComponent` + `CanvasRenderer`, stable category colors on links/nodes, legible dimming (`0.25` link / `0.7` node opacity, readable secondary text) when a path is highlighted, dynamic vertical height + `hideOverlap` for dense tool lists, truncated labels with XSS-safe rich tooltips, and 2D-canvas fallback.
  - `ReportSankeySection.tsx`: full-width `"How did time divide across categories and tools?"` workspace with keyboard path-highlight controls, `Expand Other` / `Collapse Other` toggle, inline traced-path supporting intervals reusing `<ReportIntervalsTable />` (zero private titles/URLs/notes) with `Open in Day view` + `← Back to report` snapshot restoration (`sankeySelectedId`, `sankeyOtherExpanded`), and an auto-revealed keyboard-accessible semantic flow table.
- **Tokens, design docs, and tests**: Add `--ds-report-sankey-height`, `--ds-sankey-row-height`, `--ds-sankey-node-width`, `--ds-sankey-node-gap`, and `--ds-sankey-label-max-width` in `src/client/styles/tokens.css`, update `docs/DESIGN.md`, and verify treemap parity, dense labels, empty states, narrow layouts (1440/1024/390px), and synthetic screenshots.

## Impact

- Affected specs: `openspec/specs/reports/spec.md` (adds Sankey flow requirement & scenarios).
- Affected code: `src/domain/reportHierarchy.ts`, `src/domain/index.ts`, `src/client/styles/tokens.css`, `src/client/reports/` (`echartsTheme.ts`, `EChartsSankeyFlow.tsx`, `ReportSankeySection.tsx`, `ReportsWorkspace.tsx`, `ReportsWorkspace.module.css`), `docs/DESIGN.md`, and unit/UI/E2E tests.
