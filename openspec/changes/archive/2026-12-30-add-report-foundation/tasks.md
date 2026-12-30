# Tasks

## 1. Domain report engine and versioned contracts (#17)

- [x] 1.1 Implement pure `src/domain/reports.ts` (`MAX_REPORT_RANGE_DAYS`, `MAX_REPORT_RANGE_MS`, `buildReportRangeQuery`, `resolveSpanAttribution`, `computeActivityReport`, `filterReportIntervals`, `groupDenseReportItems`, `sumReportIntervalsDurationMs`) and export from `src/domain/index.ts`.
- [x] 1.2 Add strict Zod v4 contracts in `src/contracts/reports.ts` (`REPORTS_SUMMARY_ENDPOINT_PATH`, `reportSummaryResponseV1Schema`, types/parsers), export from `src/contracts/index.ts`, and create `fixtures/contracts/report-summary.v1.json`.
- [x] 1.3 Write unit and contract tests (`tests/domain/reports.test.ts`, `tests/contracts/reports.contract.test.ts`) verifying conservation invariants, synthetic week + edited entries reconciliation, no browser double counting, distinct Unknown/Unassigned/Unattributed totals, DST midnight slicing, and 14-day (336h) max-range enforcement.

## 2. Server route, client API, and Demo parity (#17)

- [x] 2.1 Implement read-only `GET /api/v1/reports/summary` in `src/server/routes/reports.ts` (enforcing `MAX_REPORT_RANGE_MS`, validating basis/filters, zero SQLite writes on first read) and register in `src/server/routes/index.ts`.
- [x] 2.2 Add `getReportSummary` to `DayspliceClient` (`src/client/api/client.ts`) and `createDemoClient` (`src/client/day-review/demoClient.ts`), plus server/demo route tests (`tests/server/reports.routes.test.ts`).

## 3. Reports workspace, ECharts prototype, accessible table, and drill-down (#17)

- [x] 3.1 Build lazy-loaded tree-shaken ECharts prototype (`src/client/reports/EChartsBarPrototype.tsx`) with shared CSS tokens, dense-label truncation, expandable `Other` grouping, `prefers-reduced-motion`, keyboard highlight sync, and graceful fallback.
- [x] 3.2 Build `src/client/reports/ReportsWorkspace.tsx` and styles (`src/client/reports/ReportsWorkspace.module.css`) with shared range/basis/project/category filters, distinct coverage/unassigned/unattributed summary cards, dimension tabs, accessible semantic table, and supporting interval drill-down panel.
- [x] 3.3 Wire `Reports` into `DayReview.tsx` and `useDayReview.ts` (`Day | Week | Reports` switcher, URL query synchronization, `Open in Day view` interval selection, and `← Back to report` filter + drill-down restoration).

## 4. Verification, visual review, and delivery (#17)

- [x] 4.1 Write client UI tests (`tests/client/reports.ui.test.tsx`) and Playwright E2E tests (`e2e/reports-foundation.spec.ts`) covering shared filters, Observed vs Edited parity, browser site attribution without double counting, distinct Unknown/Unassigned/Unattributed display, max-range enforcement, keyboard table fallback, drill-down to Day view + Back to report restoration, privacy (zero raw titles/URLs/notes), and 1440/1024/390px responsive layouts.
- [x] 4.2 Capture and inspect synthetic screenshots at 1440px, 1024px, and 390px, update `docs/DESIGN.md`, `docs/STACK.md`, `AGENTS.md`, and `README.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
