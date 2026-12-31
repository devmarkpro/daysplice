# quarterly-view Specification

## Purpose

Provide a dedicated Quarter-at-a-glance view (`YYYY-Q1`–`YYYY-Q4`) over bounded long-range rollups so a person can compare 3 calendar months side by side, inspect ~13-week momentum trends, track category and project allocation shifts across the quarter, see partial/unknown coverage honestly, and drill directly into Month, Week, or Day views with filters preserved.

## ADDED Requirements

### Requirement: Pure quarterly 3-month comparison, weekly momentum, and allocation shift model
The domain layer SHALL transform a quarterly rollup (90–92 local calendar days across 3 months and clipped ISO weeks) into a pure `QuarterViewModel` with exact millisecond-conserving category/project stacked segments, honest month-over-month deltas (`null` percentage on zero baselines), weekly momentum columns with round-hour axis ticks, a 3-month allocation shift matrix, exact DST transition hours, and traceable rhythm statistics without Node or DOM dependencies.

#### Scenario: Building quarterly models across leap-year Q1, DST quarters, and empty quarters
- **WHEN** `buildQuarterViewModel` is called for leap-year `2024-Q1` (91 days), standard `2026-Q1` (90 days with 23h DST transition in `America/New_York`), `2026-Q4` (92 days with 25h fall-back DST), `2026-Q2` in `Australia/Lord_Howe` (24.5h DST), and an empty quarter in both `"category"` and `"project"` color modes
- **THEN** `months` contains all 3 calendar months summing exactly to `totals.filteredActiveMs`, `weeks` sums exactly to `totals.filteredActiveMs`, every month's and week's stacked segments and the allocation shift matrix conserve exact `filteredActiveMs`, zero baselines yield `null` percentage deltas and `null` shift points, exact DST transition hours are reported, and empty quarters yield `null` for `averageActiveWeekMs`, `busiestMonth`, and `busiestWeek`

### Requirement: Quarter-at-a-glance visual workspace with Observed/Edited separation and coverage honesty
The Quarterly view SHALL render the shared 5-card Observed/Edited totals strip, 3-month comparison cards, an interactive weekly stacked momentum chart with an inline Selected Week Inspector, a 3-month allocation shift matrix, a draft-committed `Year` + `Q1..Q4` jump control, loading-persistent `Color by` and display switches, and explicit partial/unknown/missing-watcher coverage indicators using Daybreak `--ds-*` tokens and stable category/project colors.

#### Scenario: Exploring a quarter across Observed and Edited bases, filters, color keys, and Demo mode
- **WHEN** a person opens `/demo/quarter/2026-Q1`, toggles `Observed` vs `Edited`, switches `Color by` between `Category` and `Project`, toggles `Table only` across a filter or basis change, jumps to `2024-Q1` (91 days), and inspects weeks with unknown or partial coverage
- **THEN** zero ActivityWatch or `/api/*` requests occur in Demo mode, **Observed** and **Edited** totals remain independently labeled and reconcile identically with summed monthly and weekly buckets, presentation choices survive reload without resetting, partial/unknown coverage displays explicit badges and diagonal hatching, and layouts remain overflow-free across `1440px`, `1024px`, `390px`, and `195px` in light, dark, and custom-accent themes

### Requirement: Keyboard navigation, semantic summary tables, and filter-preserving drill-down into Month, Week, and Day
The Quarterly view SHALL support keyboard arrow-key navigation across weekly momentum bars, keep accessible Weekly/Monthly/Daily summary tables reconciling every visual total, and allow drilling from any month or week into Month, Week, or Day views while preserving active device, basis, project, and category filters and supporting a clean return path.

#### Scenario: Keyboard navigating weekly momentum bars and drilling into Month, Week, and Day
- **WHEN** a person navigates weekly momentum bars with arrow keys (`ArrowRight`, `ArrowLeft`, `Home`, `End`) to inspect weeks, activates **Open week in Week view** or **Open month** while a project/category filter and `Observed` or `Edited` basis are active, and returns via **← Back to <Quarter>** or browser Back
- **THEN** keyboard focus moves predictably with a visible focus ring distinct from selection, the Selected Week Inspector updates immediately, Month, Week, or Day view opens on the chosen period with device, basis, and filters intact, and returning restores `/quarter/YYYY-Qn` (or `/demo/quarter/YYYY-Qn`) with active filters and basis preserved
