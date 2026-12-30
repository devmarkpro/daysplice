# Tasks

## 1. Specification & pure domain focus analysis (#19)

- [x] 1.1 Specify user-defined labels, thresholds, category roles, local-only settings lifecycle, separation of context changes vs distractions, focus score formula, missing-observation rules, and worked counting examples in `openspec/changes/add-focus-distractions-analysis/`.
- [x] 1.2 Extract shared `partitionReportRangeIntoTimeBins` in `src/domain/reportPatterns.ts` and implement pure `src/domain/focusMetrics.ts` (`DEFAULT_FOCUS_METRIC_SETTINGS`, `FOCUS_COUNTING_EXAMPLES`, `normalizeFocusMetricSettings`, `computeFocusAnalysis`) exported from `src/domain/index.ts`.
- [x] 1.3 Write thorough domain unit tests (`tests/domain/focusMetrics.test.ts`) covering brief switches, brief returns to anchor, session-start brief detours, sustained changes, same-context & default-unassigned tool switches, `category-and-project` vs `app-or-site` grouping, user-labeled distraction categories, idle gaps, Unknown/incompleteRanges gaps, absent `coverageSpans`, empty days, zero counts, midnight crossings, 23h/25h + 30m `Australia/Lord_Howe` DST transitions, NaN/negative/prototype-safe inputs, and per-cell 30m conservation.

## 2. Focus heatmap, daily comparison lines, and transition inspector UI (#19)

- [x] 2.1 Add dedicated blue-to-orange focus scale tokens (`--ds-focus-scale-*`), distinct non-ramp daily line tokens (`--ds-focus-line-*`), and chart dimension tokens (`--ds-chart-symbol-size*`, `--ds-text-micro-size`) to `src/client/styles/tokens.css` and `src/client/reports/echartsTheme.ts`.
- [x] 2.2 Extract shared `echartsHeatmapShared.ts` and build lazy-loaded `EChartsFocusHeatmap.tsx` (aligned days/slots/DST, blue-to-orange scale, contrast-safe markers & selection border, Unknown diagonal hatch, hidden non-overriding `VisualMapComponent`, rich tooltips, canvas fallback).
- [x] 2.3 Build lazy-loaded `EChartsDailyFocusLines.tsx` (straight lines `smooth: false`, non-negative integer y-axis, `connectNulls: false`, distinct sky-solid/magenta-dashed line + symbol pairing, rich tooltips, canvas fallback).
- [x] 2.4 Build `FocusAnalysisSection.tsx` (draft-preserving user-defined labels/thresholds/category-role editor + worked counting examples disclosure, active-filter & unassigned notices, interactive traceable summaries, focus heatmap + daily comparison lines + keyboard-accessible table equivalents, and Counted Transitions Inspector with `Open in Day view`) and integrate into `ReportsWorkspace.tsx` (shared bin-change reset + unified `ReportUiSnapshot`) + `ReportsWorkspace.module.css`.

## 3. Tests, visual verification, docs, and review (#19)

- [x] 3.1 Add client UI tests (`tests/client/focusAnalysis.ui.test.tsx`) and Playwright E2E tests (`e2e/reports-focus.spec.ts` sharing `assertZeroOverflowAtWidths` in `e2e/server.ts`) covering draft-preserving label/threshold typing, brief switches vs sustained changes, idle & unknown gaps, empty days/zero counts, transition inspection, Day view handoff + full Back to report restoration, privacy, and 1440/1024/390px narrow layouts.
- [x] 3.2 Re-capture and inspect updated synthetic screenshots at 1440px, 1024px, and 390px, update `docs/DESIGN.md`, pass `npm run check`, verify Vite dev-mode rendering, archive the OpenSpec change, and verify green CI + Sonar.
