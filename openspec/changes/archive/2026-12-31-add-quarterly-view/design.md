# Design: Quarterly view for 3-month trends and project/category allocation (#66)

## Context

`GET /api/v1/reports/rollup?horizon=quarter&quarter=YYYY-Qn` returns reconciled `totals`, `coverage`, `byCategory`, `byProject`, `byAttribution` + `otherAttribution`, `byMonth` (3 calendar months), `byWeek` (~13–14 clipped ISO weeks), and `byDay` (90–92 local calendar days). At a quarterly scale, individual day cells are too dense; users want a clear three-layer hierarchy: **3-month comparison**, **13-week momentum**, and **allocation shift across the three months**, backed by exact semantic tables and direct drill-down into Month, Week, and Day.

## Goals / Non-Goals

- **Goals**:
  - Present a cohesive macro quarterly overview tailored to 90–92 days (`Q1`–`Q4`, including 91-day leap-year Q1 and DST transition quarters).
  - Conserve exact `filteredActiveMs` across the 3 month cards, ~13–14 weekly momentum columns, allocation shift matrix, legend, and semantic tables in both **Observed** and **Edited** bases.
  - Honor Daybreak (`docs/DESIGN.md`): shared `--ds-*` tokens in `tokens.css`, stable `--ds-color-*` category/project colors, `--ds-soft-accent` selection without decorative gradients on data marks, diagonal hatching strictly for partial/unknown/missing-watcher coverage, keyboard arrow navigation, reduced motion, and zero horizontal overflow at `1440px`, `1024px`, `390px`, and `195px`.
  - Provide direct drill-down into **Month**, **Week**, and **Day** views while preserving device, basis, project, and category filters and supporting the `← Back to <Quarter>` return banner and browser Back/Forward.
- **Non-Goals**:
  - Inline editing of raw intervals inside Quarter view.
  - Year-wide 52-week heatmaps or adaptive Custom presets (reserved for #67 and #68).

## Decisions

### 1. Pure quarterly analytics model (`src/domain/quarterView.ts`)
Reuses `buildStackedRollupSegments`, `computeNiceDurationAxis`, `RollupColorBy`, and `StackedRollupSegment` from `src/domain/monthView.ts` so category/project slice normalization and axis tick generation stay in one canonical place:
- **Month comparisons**: Maps the 3 `byMonth` entries to `QuarterMonthCardModel`, computing month-over-month duration delta (`deltaFromPrevMonthMs`) and percentage delta (`deltaFromPrevMonthPercent`, strictly `null` when previous month active time is `0` so zero baselines never show misleading percentages).
- **Weekly momentum**: Maps `byWeek` to `QuarterWeekColumnModel` with exact category/project stacked segments, `hasCoverageGap` (`unknownMs > 0 || partialDays > 0 || missingWatcherDays > 0`), `isPeakWeek`, and `averageActiveDayMs`.
- **Allocation shift**: Pivots the 3 months' category (or project) slices into `QuarterAllocationShiftRow` sorted by quarter duration (Unassigned last), reporting each month's exact `durationMs` and `percent` plus `shiftPoints` (`m3.percent - m1.percent`, strictly `null` when either Month 1 or Month 3 has zero total active time).
- **Exact DST hours**: Detects every local day with `rangeDurationMs !== 24h` and records exact rounded hours (`23`, `23.5`, `24.5`, `25`).

### 2. Three-part visual composition + shared horizon primitives
- **3-Month Comparison Columns**: 3-column desktop grid (`repeat(3, minmax(0, 1fr))`), collapsing to 1 column below `760px`. Each card highlights total active duration, share of quarter, honest MoM delta, proportional stacked bar, top-3 mix, coverage badge/hatching if impaired, and **`Open month`**.
- **13-Week Momentum Trend Chart + Inline Selected Week Inspector**: Semantic HTML/CSS stacked vertical bars (zero CLS, instant theme/custom-accent reactivity, native keyboard focus) with `ArrowLeft`/`ArrowRight`/`Home`/`End` roving focus synced to the inline **Selected week inspector** (`Categories` + `Projects` breakdowns + **`Open week in Week view`**, **`Open month`**, and **`Open start day`**).
- **3-Month Allocation Shift Table**: Accessible semantic table pairing compact proportional share bars with exact tabular durations and `M1 → M3` share-point deltas.
- **Loading-persistent controls**: `QuarterHorizonView`'s `colorBy`, `displayMode`, and `tableTab` states live in `HorizonRollupFoundation` alongside Month's so switching filters, basis, or quarters never resets user presentation choices, and the `Year` + `Q1..Q4` picker commits only on form submit (`Go`/`Enter`) so typing a 4-digit year never navigates prematurely.

## Risks / Trade-offs

- **Empty or single-month quarters**: When a quarter has 0 active time (or only one active month), `averageActiveWeekMs`, `busiestMonth`, `busiestWeek`, MoM percentage deltas, and `M1 → M3` shift points cleanly stay `null` / `—` rather than displaying misleading zeroes or division artifacts.
