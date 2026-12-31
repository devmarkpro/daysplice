# monthly-view Specification

## Purpose

Provide a dedicated Month-at-a-glance view (`YYYY-MM`) over bounded long-range rollups so a person can read daily totals, weekly rhythms, category and project allocation shifts, DST transitions, and coverage gaps across any 28–31-day calendar month, then drill directly into Day or Week view with filters preserved and a clean return path.

## ADDED Requirements

### Requirement: Pure Monday-Sunday calendar grid and stacked breakdown model
The domain layer SHALL transform a monthly rollup into a Monday–Sunday calendar grid (4, 5, or 6 week rows) with out-of-month padding cells, exact weekly subtotals, proportional category or project stacked segments conserving `filteredActiveMs` to the millisecond, DST 23h/25h day markers, and traceable month rhythm statistics without Node or DOM dependencies.

#### Scenario: Building calendar grids across 28, 29, 30, and 31-day months and DST transitions
- **WHEN** `buildMonthCalendarModel` is called for standard February (`2026-02`, 28 days), leap-year February (`2024-02`, 29 days), 30-day April (`2026-04`), 31-day spring-forward March (`2026-03` in `America/New_York` with a 23-hour day), and fall-back November (`2026-11` with a 25-hour day) in both `"category"` and `"project"` color modes
- **THEN** each week row has exactly 7 Monday–Sunday slots with out-of-month slots marked `inMonth: false`, all in-month day durations sum exactly to `totals.filteredActiveMs`, every day's and week's stacked segments sum exactly to its `filteredActiveMs`, DST transition days are flagged accurately, and an empty month yields `averageActiveDayMs: null` and `peakDay: null`

### Requirement: Month-at-a-glance visual workspace with Observed/Edited separation and coverage honesty
The Monthly view SHALL render the shared 5-card Observed/Edited totals strip, a Monday–Sunday interactive calendar grid paired with weekly subtotals, an inline Selected Day Inspector, a synced daily stacked breakdown trend chart with `Color by: Category | Project` switching, a `Calendar + trend | Table only` toggle, direct `YYYY-MM` month jumping, and explicit `Partial` / `Unknown` / `No window watcher` indicators using shared Daybreak `--ds-*` tokens and stable category/project colors.

#### Scenario: Inspecting a month across Observed and Edited bases, filters, and Demo mode
- **WHEN** a person opens `/demo/month/2026-03` (or Live `/month/YYYY-MM`), toggles `Observed` vs `Edited`, switches `Color by` between `Category` and `Project`, applies a project or category filter, jumps to `2024-02` (29 days) or `2026-02` (28 days), and inspects a day with partial/unknown coverage
- **THEN** zero ActivityWatch or `/api/*` requests occur in Demo mode, **Observed** and **Edited** totals remain independently labeled and reconcile identically with summed daily and weekly buckets, every calendar cell and stacked bar displays literal duration/labels without relying on color alone, partial/unknown days display diagonal hatching and explicit coverage labels, and layouts remain free of horizontal overflow across `1440px`, `1024px`, `390px`, and `195px` in light, dark, and custom-accent themes

### Requirement: Full keyboard navigation, accessible summary tables, and filter-preserving drill-down with return path
The Monthly view SHALL support keyboard arrow-key navigation across calendar days, keep semantic Daily and Weekly tables reconciling every visual total, and allow drilling from any day or week into Day or Week view while preserving active device, basis, project, and category filters and offering a clean return action back to the originating Month view.

#### Scenario: Keyboard navigating calendar days, drilling into Day and Week, and returning to Month
- **WHEN** a person moves focus across calendar cells with arrow keys (`ArrowRight`, `ArrowDown`, `Home`, `End`), activates **Open day in Day view** or **Open week** while a project or category filter and `Observed` or `Edited` basis are active, and then selects the **← Back to <Month>** return banner (or browser Back)
- **THEN** keyboard focus moves predictably with a visible focus ring distinct from selection, the Selected Day Inspector updates immediately, Day or Week view opens on the chosen date/week with active device, basis, and filters intact, and clicking **← Back to <Month>** returns directly to `/month/YYYY-MM` (or `/demo/month/YYYY-MM`) with the same filters and basis restored
