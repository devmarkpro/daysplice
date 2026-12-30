# Tasks

## 1. Pure domain Sankey flow & treemap parity (#21)

- [x] 1.1 Implement pure `buildReportSankeyFlow` and `computeSankeyHighlightSet` in `src/domain/reportHierarchy.ts` directly over `buildCategoryTreemap` (range → category → app/site/Unattributed/Other flows, Kirchhoff flow conservation, per-category Other counts, repeated-app merging without double counting, and expandable `Other` grouping) and export from `src/domain/index.ts`.
- [x] 1.2 Add comprehensive Sankey unit tests in `tests/domain/reportHierarchy.test.ts` verifying Kirchhoff flow conservation, exact per-link and category treemap parity on the reference week (`dense-week.v1.json`), repeated apps across categories, foreground websites, `Unattributed` visibility under dense grouping, dense tool grouping & expansion, single-tail non-collapse, distinct category/tool IDs for identical names, category/tool/Other/link path highlight sets, and empty ranges.

## 2. Full-width ECharts Sankey & accessible flow table UI (#21)

- [x] 2.1 Add Sankey dimension tokens (`--ds-report-sankey-height`, `--ds-sankey-row-height`, `--ds-sankey-node-width`, `--ds-sankey-node-gap`, `--ds-sankey-label-max-width*`) to `src/client/styles/tokens.css` and expose via `src/client/reports/echartsTheme.ts`.
- [x] 2.2 Build lazy-loaded `src/client/reports/EChartsSankeyFlow.tsx` (tree-shaken `SankeyChart`, stable category colors, legible `0.25`/`0.7` path dimming, high-contrast dashed `Other` node, dynamic height + `hideOverlap` for dense labels, token-driven label badges, XSS-safe rich tooltips, and 2D-canvas fallback callback).
- [x] 2.3 Build `src/client/reports/ReportSankeySection.tsx` (full-width Sankey workspace, full keyboard path highlight bar including `Unattributed` & `Other`, `Expand Other` / `Collapse Other` focus & stale-selection handling, inline traced-path inspector reusing `<ReportIntervalsTable />`, and eager-fallback keyboard-accessible semantic flow table) and integrate into `ReportsWorkspace.tsx` (`ReportUiSnapshot` restoration) + `ReportsWorkspace.module.css`.

## 3. Tests, visual verification, docs, and review (#21)

- [x] 3.1 Add client UI tests (`tests/client/reportSankey.ui.test.tsx`) and Playwright E2E tests (`e2e/reports-sankey.spec.ts`) covering range → category → tool flows, path highlighting, `Other` panel & stale-selection cleanup, table link tracing, unattributed & grouped flows, treemap consistency, dense labels, empty range & canvas fallback, Day view handoff + Back to report restoration, privacy, and 1440/1024/390px narrow layouts.
- [x] 3.2 Capture and inspect synthetic screenshots at 1440px, 1024px, and 390px, verify Vite dev-mode rendering, update `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
