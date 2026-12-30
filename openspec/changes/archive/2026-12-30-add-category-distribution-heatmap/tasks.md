# Tasks

## 1. Domain coverage spans, distribution ring, and heatmap binning (#18)

- [x] 1.1 Extend `src/domain/reports.ts`, `src/contracts/reports.ts`, `fixtures/contracts/report-summary.v1.json`, `src/server/routes/reports.ts`, and `src/client/day-review/demoClient.ts` with optional privacy-safe `coverageSpans` (`idle` / `unknown` day-clipped ranges) validated for exact conservation.
- [x] 1.2 Implement pure `src/domain/reportPatterns.ts` (`buildCategoryDistribution`, `computeCategoryHeatmap` with `60m` and `30m` bin sizes, DST 23h/25h alignment, mixed-category breakdown, Unknown/Idle coverage, and supporting interval links) and export from `src/domain/index.ts`.
- [x] 1.3 Write unit tests (`tests/domain/reportPatterns.test.ts`) verifying dense reference-week totals, `60m` vs `30m` bin conservation, mixed-category cells, missing/unknown data, empty days, midnight crossings, and both 23h/25h DST transitions.

## 2. Category Distribution Ring and Weekly Category Heatmap UI (#18)

- [x] 2.1 Extract shared ECharts theme/canvas helpers into `src/client/reports/echartsTheme.ts` and `useManagedECharts.ts`, and refactor `EChartsBarPrototype.tsx` to reuse them.
- [x] 2.2 Build lazy-loaded `EChartsDistributionRing.tsx` + `CategoryDistributionRing.tsx` (donut ring, centered total + basis, ranked legend, percentages, expandable Other, keyboard highlight sync, and table fallback).
- [x] 2.3 Build lazy-loaded `EChartsCategoryHeatmap.tsx` + `WeeklyCategoryHeatmap.tsx` (`60m`/`30m` bin toggle, consistent category colors, Unknown diagonal hatch, mixed-cell markers + detail inspector, keyboard-accessible table equivalent, and direct `Open in Day view` drill-down).
- [x] 2.4 Integrate `CategoryDistributionRing` and `WeeklyCategoryHeatmap` into `ReportsWorkspace.tsx` and update `ReportsWorkspace.module.css` + `src/client/styles/tokens.css`.

## 3. Tests, visual verification, docs, and review (#18)

- [x] 3.1 Add client UI tests (`tests/client/reportPatterns.ui.test.tsx`) and Playwright E2E tests (`e2e/reports-patterns.spec.ts`) covering distribution ring + ranked legend + expandable Other, heatmap `60m`/`30m` bins, mixed-cell details, missing/unknown data, keyboard table equivalent, route to Day view + Back to report, and 1440/1024/390px narrow layouts.
- [x] 3.2 Capture and inspect synthetic screenshots at 1440px, 1024px, and 390px, update `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
