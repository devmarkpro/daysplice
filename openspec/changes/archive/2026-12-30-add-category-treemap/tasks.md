# Tasks

## 1. Pure domain category-to-tool hierarchy & reconciliation (#20)

- [x] 1.1 Implement pure `src/domain/reportHierarchy.ts` (`TREEMAP_OTHER_KEY`, `buildCategoryTreemap`, composite `${categoryFilterValue}::${attributionKey}` keys, tiny-tile grouping into sorted `groupedChildren`, and exact parent/global total reconciliation) and export from `src/domain/index.ts`.
- [x] 1.2 Write domain unit tests (`tests/domain/reportHierarchy.test.ts`) verifying dense reference-week reconciliation, same app across multiple categories, foreground website vs browser non-double-counting, `Unattributed` manual entries, tiny-tile grouping & expansion, single-tiny-tile non-collapse, archived categories, zero-duration intervals, deterministic tie-breaking, long names, and empty ranges.

## 2. Full-width ECharts Category Treemap & accessible table UI (#20)

- [x] 2.1 Add optional `onChartClick` support to `src/client/reports/useManagedECharts.ts`, shared `formatAttributionKindBadge` in `ReportIntervalsTable.tsx`, and `--ds-report-treemap-height` + treemap label tokens to `src/client/styles/tokens.css` and `echartsTheme.ts`.
- [x] 2.2 Build lazy-loaded `src/client/reports/EChartsCategoryTreemap.tsx` (tree-shaken `TreemapChart`, stable category tokens, `upperLabel` parent headers with selection border, `visibleMin: 0`, truncated leaf labels, quiet ink dashed `Other` tiles, XSS-safe tooltips, and 2D-canvas fallback callback).
- [x] 2.3 Build `src/client/reports/CategoryTreemapSection.tsx` (full-width treemap, keyboard category zoom pills, expandable sorted `Other` remainder list, inline supporting intervals via `<ReportIntervalsTable />`, and auto-revealed keyboard-accessible nested table parity) and integrate into `ReportsWorkspace.tsx` (`ReportUiSnapshot` restoration) + `ReportsWorkspace.module.css`.

## 3. Tests, visual verification, docs, and review (#20)

- [x] 3.1 Add client UI tests (`tests/client/categoryTreemap.ui.test.tsx`) and Playwright E2E tests (`e2e/reports-treemap.spec.ts`) covering nested tiles, same app across categories, `Unattributed` manual entries, expanding tiny tiles into a sorted list, empty range & canvas fallback, keyboard drill-down, long names, Day view handoff + Back to report restoration, privacy, and 1440/1024/390px narrow layouts.
- [x] 3.2 Capture and inspect synthetic screenshots at 1440px, 1024px, and 390px, verify Vite dev-mode rendering, update `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
