# Change: Explain focus, distractions, and context changes (#19)

## Why

Issue #19 asks Daysplice to give users a transparent view of interruptions and periods of focus without inferring distraction from every app switch or implying good/bad work through category colors. Users need clear, user-defined labels, editable thresholds, concrete counting examples, a focus heatmap aligned to the same local days and time bins as the category heatmap, daily comparison lines for context changes and distractions that never bridge missing observations, traceable summaries grounded directly in displayed numbers, and full inspection of the exact transitions behind every count.

## What Changes

- **Pure domain focus & transition analysis (`src/domain/focusMetrics.ts`, reusing `partitionReportRangeIntoTimeBins` from `src/domain/reportPatterns.ts`)**:
  - Specifies default and user-editable **Focus Metric Settings** (`FocusMetricSettings`, local-only exploration controls):
    - **User-defined focus band labels**: `bandLabels.low` (0–39, default `"Fragmented"`), `bandLabels.mid` (40–69, labeled midpoint `50`, default `"Mixed"`), `bandLabels.high` (70–100, default `"Steady focus"`).
    - **User-defined category roles**: each category defaults to `"neutral"` (never hardcoded as bad) and can be explicitly tagged `"focus"` (narrows Deep focus runs without penalizing neutral categories) or `"distraction"` (counts entries as distractions).
    - **User-defined thresholds**: `briefSwitchMaxMinutes` (default `3m`, range `1–15m`), `idleBreakMinMinutes` (default `5m`, range `1–60m`), `focusRunMinMinutes` (default `20m`, range `5–120m`), and `contextBasis` (`"category"` default — grouping unassigned intervals under `Unassigned` so raw app switches are never inferred as distractions; `"category-and-project"`; or explicit opt-in `"app-or-site"`).
  - Separates **context changes** from **distractions** deterministically with worked counting examples (`FOCUS_COUNTING_EXAMPLES`), O(N log N) return-to-anchor detection, non-double-counted brief or sustained returns, range-end truncation guards, and single-source DST-safe 15-minute bin partitioning.
- **UI & lazy ECharts views (`src/client/reports/`)**:
  - Shared `echartsHeatmapShared.ts` option/resize/highlight/decal layer reused by both `EChartsCategoryHeatmap.tsx` and `EChartsFocusHeatmap.tsx`.
  - `FocusAnalysisSection.tsx`: user-editable metric definitions/thresholds/category roles (with raw local input drafts normalized on blur/commit) + worked counting examples disclosure, traceable summary cards with direct inspect/Day-view actions, aligned Focus Heatmap (`EChartsFocusHeatmap.tsx` using dedicated blue-to-orange `--ds-focus-scale-*` tokens with labeled `50` midpoint and Unknown hatch), Daily Comparison Lines (`EChartsDailyFocusLines.tsx` using distinct non-ramp sky/magenta straight non-negative lines with `connectNulls: false`), keyboard-accessible tables, and the **Counted Transitions Inspector** with `Open in Day view` + `← Back to report` state restoration.
- **Design tokens & documentation**: Add `--ds-focus-scale-*`, `--ds-focus-line-*`, `--ds-chart-symbol-size*`, and `--ds-text-micro-size` tokens in `src/client/styles/tokens.css`, update `docs/DESIGN.md`, and verify at 1440px, 1024px, and 390px with synthetic screenshots.

## Impact

- Affected specs: `openspec/specs/reports/spec.md`.
- Affected code: `src/domain/reportPatterns.ts`, `src/domain/focusMetrics.ts`, `src/domain/index.ts`, `src/client/styles/tokens.css`, `src/client/reports/` (`echartsTheme.ts`, `echartsHeatmapShared.ts`, `EChartsCategoryHeatmap.tsx`, `EChartsFocusHeatmap.tsx`, `EChartsDailyFocusLines.tsx`, `FocusAnalysisSection.tsx`, `ReportsWorkspace.tsx`, `ReportsWorkspace.module.css`), `docs/DESIGN.md`, and unit/UI/E2E tests.
- Zero breaking changes to `/api/v1/reports/summary` or existing Observed/Edited calculations.
