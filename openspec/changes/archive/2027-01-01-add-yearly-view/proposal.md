# Change: Add Yearly view for full-year at-a-glance activity, trends, and drill-down (#67)

## Why

At a full-year horizon (`YYYY`, 365 or 366 leap days across 12 months, 4 quarters, and 52/53 ISO weeks), users need one cohesive macro scan to spot busy seasons, track long-running project and category balance over 12 months, distinguish tracking gaps from quiet periods, and drill down cleanly into **Quarter**, **Month**, **Week**, or **Day** views with active filters preserved.

Issue #67 delivers the dedicated **Yearly view** (`YearHorizonView`) on top of the long-range rollup foundation (#64) and shared horizon primitives (#65–#66).

## What Changes

- **Pure domain Yearly model** (`src/domain/yearView.ts`, exported from `src/domain/index.ts`):
  - Builds a Monday–Sunday 52/53/54-column annual activity heatmap grid with 4-step intensity levels, month column markers (`Jan`..`Dec`), and explicit coverage-gap flags.
  - Aggregates 4 quarterly macro cards (`Q1`–`Q4`) with stacked category/project segments and honest quarter-over-quarter deltas (`null` percentage on zero baselines).
  - Builds 12 monthly stacked trend buckets (`Jan`..`Dec`) with round-hour axis scaling (`computeNiceDurationAxis`), exact DST transition hours, traceable annual rhythm stats (`longestActiveStreakDays`, `busiestQuarter`, `busiestMonth`, `peakDay`, `averageActiveMonthMs`), and exact millisecond conservation.
- **Shared stacked column chart primitive** (`HorizonStackedBarChart` in `src/client/horizons/HorizonRollupShared.tsx` + `HorizonRollupFoundation.module.css`):
  - Consolidates the keyboard-navigable stacked column chart reused by `MonthHorizonView`, `QuarterHorizonView`, `YearHorizonView`, and upcoming `CustomHorizonView` for zero code duplication.
- **Specialized Yearly view UI** (`src/client/horizons/YearHorizonView.tsx`, `YearHorizonView.module.css`, `src/client/styles/tokens.css`, `src/client/horizons/HorizonRollupFoundation.tsx`, `src/client/day-review/DayReview.tsx`):
  - Year controls bar with range metadata, leap-year and exact DST chips, draft-committed 4-digit `Year` jump form (`0002..9998`), and loading-persistent `Color by: Category | Project` and `Charts + table | Table only` switches.
  - **4-Quarter Overview Strip** (`Q1`–`Q4`) with proportional stacked bars, QoQ deltas, coverage badges, and direct **`Open quarter`** drill-downs.
  - **12-Month Stacked Trend** (`HorizonStackedBarChart`) synced with an inline **Selected month details** inspector (**Open month in Month view**, **Open quarter**, **Open first week**).
  - **Annual Activity Heatmap** (52/53/54 Monday–Sunday columns × 7 rows, explicit 4-level intensity legend + diagonal-hatched coverage gap key, keyboard navigation, and inline **Selected day** drill-down bar for **Open day**, **Open week**, and **Open month**).
  - Accessible semantic **Monthly / Weekly / Daily** summary tables and shared **Categories / Projects / Apps & sites** breakdowns.
- **Verification & documentation**:
  - Update `docs/DESIGN.md`, add domain unit tests (`tests/domain/yearView.test.ts`), React UI tests (`tests/client/yearView.ui.test.tsx`), Playwright E2E tests (`e2e/yearly-view.spec.ts`), and inspect synthetic light/dark/custom-accent desktop and phone screenshots.

## Impact

- Affected specs: new `yearly-view` capability spec (`openspec/specs/yearly-view/spec.md`).
- Affected code: `src/domain/yearView.ts`, `src/domain/index.ts`, `src/client/horizons/*`, `src/client/day-review/DayReview.tsx`, `src/client/styles/tokens.css`, `docs/DESIGN.md`, `tests/domain/yearView.test.ts`, `tests/client/yearView.ui.test.tsx`, `e2e/yearly-view.spec.ts`.
- API / persistence / privacy impact: zero new API routes, zero SQLite changes, zero raw private titles/URLs/notes exposed.
