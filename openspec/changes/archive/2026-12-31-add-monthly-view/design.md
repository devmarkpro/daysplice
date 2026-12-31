# Design: Monthly view for month-at-a-glance review and drill-down (#65)

## Context

Daysplice's Monthly view operates over `RollupSummaryResponseV1` (`horizon: "month"`, `28–31` local calendar days) without transferring raw window titles, full URLs, notes, or entry labels. A month is too wide for minute-level timeline blocks, yet granular enough for comparing individual days, weekday vs. weekend rhythms, weekly effort totals, and category/project mix shifts.

## Goals / Non-Goals

- **Goals**:
  - Let users scan a full calendar month (`28`, `29`, `30`, or `31` days) as a Monday–Sunday calendar paired with weekly subtotals, a synced daily stacked trend chart, an inline selected-day inspector, and exact semantic tables.
  - Keep **Observed** and **Edited** totals strictly separated and conserve exact `filteredActiveMs` across calendar cells, stacked bars, weekly subtotals, breakdowns, and tables.
  - Honor Daybreak (`docs/DESIGN.md`): use existing `--ds-*` tokens and stable `--ds-color-*` category/project swatches, reserve diagonal hatching exclusively for Unknown/Partial coverage, keep decorative light out of data marks, and keep selection outline and keyboard focus ring visibly distinct in light, dark, and custom-accent themes.
  - Support full keyboard navigation across the calendar grid, zero hover-only data, and overflow-free responsive rendering at `1440px`, `1024px`, `390px`, and `195px` (200% phone zoom).
  - Provide a clean return path (`← Back to <Month label>` banner plus browser Back/Forward) when drilling into Day or Week view.
- **Non-Goals**:
  - Inline minute-level interval editing directly inside the Month calendar (users drill into Day or Week for interval inspection and edits).
  - Specialized Quarter, Year, or Custom visual layouts (reserved for #66–#68, though shared primitives extracted here directly serve them).

## Decisions

### 1. Pure Monday–Sunday calendar grid model in `src/domain/monthView.ts`
`buildMonthCalendarModel(input)` transforms `byDay`, `byWeek`, `projects`, `categories`, and `colorBy` (`"category" | "project"`) into a pure, framework-free `MonthCalendarModel`:
- Aligns every month onto Monday-first rows (`Mon..Sun`, matching Daysplice's Week view), producing 4, 5, or 6 week rows (`Feb 2021` = 4 rows, `Mar 2026` = 6 rows starting Sunday `Mar 1`, `Feb 2024` leap = 5 rows).
- Out-of-month leading/trailing slots are explicit `inMonth: false` padding cells so users never confuse adjacent-month dates with the current month's totals.
- Every in-month day carries exact stacked segments (`segments` summing to `day.filteredActiveMs`), `widthRatio` (`filteredActiveMs / maxDayActiveMs`), `coverageState`, and DST markers (`isDstShortDay` for `<24h`, `isDstLongDay` for `>24h`).
- Weekly rows carry exact clipped totals matching `rollup.byWeek` to the millisecond, plus per-week stacked segments.
- Month rhythm stats (`peakDay`, `busiestWeek`, `averageActiveDayMs`) are strictly derived from the displayed rollup (`averageActiveDayMs: null` when `activeDayCount === 0`, never fabricated as zero).

### 2. Calendar grid + Weekly subtotals rail + Synced Daily Stacked Trend Chart
- **Desktop (`>= 720px`)**: The Month Calendar renders as an 8-column grid (`Mon..Sun` + `Week total` rail). Every day cell prints its tabular day number, literal active duration (`—` when empty), coverage/DST markers, and a proportional horizontal stacked category/project bar (width scaled to the month's peak day, segments colored by stable `--ds-color-*` tokens). Partial/unknown days apply subtle diagonal hatching (`repeating-linear-gradient`) on the cell background — never on complete active cells — and explicitly label coverage in text and ARIA descriptions.
- **Mobile (`< 720px` and `195px`)**: The calendar stays a clean 7-column compact `M..S` date grid with day number + compact duration indicator and tap-to-inspect into the Selected Day Inspector immediately below; the Weekly Subtotals Rail stacks below as full-width week summary cards with direct `Open week` buttons so zero horizontal overflow occurs at `390px` or `195px`.
- **Daily Stacked Breakdown Trend Chart**: Built as a zero-CLS, instant-render semantic HTML/CSS column chart using shared `--ds-*` tokens (no canvas lag on theme/accent switches, native keyboard focus, works at 200% zoom and in forced-colors). Each of the 28–31 days renders as a keyboard-focusable vertical stacked column against explicit tabular hour gridlines (`0h`, midpoint, ceiling) with a synced inline legend, diagonal-hatched cap when `unknownMs > 0` or `incomplete`, and bi-directional selection sync with the calendar grid and Selected Day Inspector.
- **Color by (`Category | Project`) & View (`Calendar + trend | Table only`)**: Reuses Daybreak's inset `.modeSwitch` control. Semantic accessible **Daily** and **Weekly** tables remain accessible in both modes (toggleable in `Calendar + trend`, primary in `Table only`).

### 3. Keyboard navigation & selection clarity
- Calendar grid uses roving `tabIndex` across in-month day cells (`ArrowLeft`/`ArrowRight` ±1 day, `ArrowUp`/`ArrowDown` ±7 days, `Home`/`End` first/last in-month day of that week row, `PageUp`/`PageDown` first/last day of the month).
- Selected day displays `--ds-accent-apricot` border + `--ds-summary-surface` tint; keyboard focus displays a separate `2px` outer outline with `2px` offset so focus and selection remain distinct simultaneously across light, dark, and custom accents.

### 4. Shared horizon components & clean drill-down return banner
- Extracting `HorizonRollupShared.tsx` keeps `HorizonRollupFoundation.tsx` (used by Quarter/Year/Custom until #66–#68) and `MonthHorizonView.tsx` completely free of duplicated markup or validation logic.
- `DayReview.tsx` records a lightweight `horizonReturnContext` when opening a Day or Week from a long-range horizon view, rendering a `← Back to <Horizon label>` banner (`data-testid="back-to-horizon-banner"`) that restores the originating horizon, anchor date, basis, and filters while also preserving browser Back/Forward history.

## Risks / Trade-offs

- **6-row months (e.g., March 2026 starting on Sunday)**: Six calendar rows plus weekly rail can become tall if cells have excessive padding. Keeping cell height compact (`min-height: 78px` on desktop, `50px` on phone) keeps the full 6-row month readable in one desktop screen alongside the summary strip.
- **Dense custom accents on selected day cells**: Using `--ds-summary-surface` (already contrast-checked by `appearance.ts`) and `--ds-accent-apricot` borders preserves `>= 4.5:1` text contrast across light, dark, and saved custom accents.
