# Design: Yearly view for full-year at-a-glance activity, trends, and drill-down (#67)

## Context

`GET /api/v1/reports/rollup?horizon=year&year=YYYY` returns reconciled annual totals, coverage, category/project shares, bounded top attributions, 12 `byMonth` buckets, 52/53 `byWeek` buckets, and 365/366 `byDay` buckets without leaking private titles, URLs, or notes. A yearly view must stay fast and calm while letting users inspect macro seasonal arcs and jump straight into any quarter, month, week, or day.

## Goals / Non-Goals

- **Goals**:
  - Present a cohesive three-tier annual hierarchy: **4-quarter overview**, **12-month stacked trend + selected month inspector**, and **52/53-week annual activity heatmap + selected day strip**, paired with semantic Monthly/Weekly/Daily tables.
  - Conserve exact `filteredActiveMs` across quarters, 12 months, 365/366 heatmap cells, legend, and tables in both **Observed** and **Edited** bases.
  - Consolidate the shared keyboard-navigable `HorizonStackedBarChart` primitive in `HorizonRollupShared.tsx` so Month, Quarter, Year, and Custom views share one zero-duplication chart implementation.
  - Keep rendering fast (plain CSS grid + tokens, zero extra bundle weight, zero CLS) and overflow-free across `1440px`, `1024px`, `390px`, and `195px` in light, dark, and custom-accent modes.
- **Non-Goals**:
  - Inline raw interval editing inside Year view.
  - Adaptive Custom range presets (reserved for #68).

## Decisions

### 1. Pure annual model (`src/domain/yearView.ts`)
- **4-quarter rollup**: Groups the 12 `byMonth` entries into `Q1`–`Q4` by month index (`0..2`, `3..5`, `6..8`, `9..11`), summing exact category and project slice durations and computing honest QoQ duration & percentage deltas (`null` percentage when previous quarter active time is zero).
- **12-month stacked trend**: Builds 12 `YearMonthColumnModel` entries with exact category/project stacked segments, coverage gap flags (`unknownMs > 0 || partialDays > 0 || missingWatcherDays > 0`), and round-hour `monthlyAxis`.
- **52/53/54-column Monday–Sunday heatmap**: Walks all 365/366 `byDay` entries chronologically, placing each day at its Monday-first weekday row (`0..6`) and advancing to a new column on each Monday. Out-of-year leading/trailing slots are explicit `inYear: false` padding slots. Each active day receives a literal quartile intensity level (`1..4`, with `0` for empty days) relative to `maxDayActiveMs`. Coverage gaps (`unknownMs > 0 || incomplete || partial || missing-watcher`) are flagged explicitly so they render with diagonal hatching rather than blending into quiet days.
- **Longest active streak**: Counts the longest consecutive run of local calendar days with `filteredActiveMs > 0` (`0` when empty).

### 2. Shared `HorizonStackedBarChart` & fast annual heatmap rendering
- Extracting `HorizonStackedBarChart` into `HorizonRollupShared.tsx` gives Month, Quarter, Year, and Custom one consistent keyboard-accessible stacked bar chart (`ArrowLeft`/`ArrowRight`/`Home`/`End`, roving `tabIndex`, `--ds-soft-accent` selection, `--ds-focus-ring`, `195px` inset selection, diagonal-hatched coverage gap caps).
- The 52/53-week annual heatmap uses an internal horizontally scrollable container (`.heatmapScrollWrap`) on narrow viewports so all 365/366 squares remain crisp and tappable without causing page-level horizontal overflow at `390px` or `195px`, with keyboard navigation (`ArrowRight`/`ArrowLeft` ±7 days, `ArrowDown`/`ArrowUp` ±1 day, `Home`/`End` first/last day of year) updating an inline Selected Day strip with direct **Open day**, **Open week**, and **Open month** buttons.

## Risks / Trade-offs

- **366 interactive buttons in the annual heatmap**: Rendering 366 lightweight `<button>` elements with roving `tabIndex` (only 1 button in the Tab sequence!) keeps Tab navigation instant while giving screen-reader and keyboard users direct access to every day of the year.
