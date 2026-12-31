# yearly-view Specification

## Purpose

Provide a dedicated full-year overview (`YYYY`, 365 or 366 leap days) over bounded long-range rollups so a person can spot seasonal patterns, compare all 4 quarters, inspect 12-month category and project allocation trends, distinguish tracking gaps from quiet days on an annual activity heatmap, and drill directly into Quarter, Month, Week, or Day views with filters preserved.

## ADDED Requirements

### Requirement: Pure annual 4-quarter, 12-month trend, and calendar-week heatmap model
The domain layer SHALL transform a yearly rollup (365 or 366 days across 12 months and every intersecting Monday–Sunday calendar week) into a pure `YearViewModel` containing 4 quarterly cards with honest QoQ deltas, 12 monthly stacked columns with round-hour axis ticks, a Monday–Sunday annual heatmap grid with 4-step intensity levels and month markers, exact DST hours, and annual rhythm statistics without Node or DOM dependencies.

#### Scenario: Building annual models across 365-day standard years, 366-day leap years (including Sunday-start 54-column years), DST transitions, and empty years
- **WHEN** `buildYearViewModel` is called for standard `2026` (365 days, two DST days in `America/New_York`), Monday-start leap-year `2024` (366 days including `2024-02-29`, 53 columns), Sunday-start leap-year `2012` (366 days requiring 54 Monday–Sunday calendar-week columns), and an empty year in both `"category"` and `"project"` color modes
- **THEN** `quarters` contains 4 quarters summing exactly to `totals.filteredActiveMs`, `months` contains 12 months summing exactly to `totals.filteredActiveMs`, heatmap in-year cells equal 365 or 366 days summing exactly to `totals.filteredActiveMs` with one column per intersecting Monday–Sunday calendar week (including 54 columns for Sunday-start leap years), every quarter and month stacked segment list conserves its exact `filteredActiveMs`, zero-baseline QoQ percentage deltas are `null`, `longestActiveStreakDays` counts consecutive active days accurately, and an empty year yields `null` for `averageActiveMonthMs`, `busiestQuarter`, `busiestMonth`, and `peakDay`

### Requirement: Whole-year visual workspace with Observed/Edited separation and coverage honesty
The Yearly view SHALL render the shared 5-card Observed/Edited totals strip, 4-quarter overview cards, an interactive 12-month stacked trend chart with an inline Selected Month Inspector, an annual Monday–Sunday calendar-week activity heatmap covering every intersecting week (52–54 columns) with intensity and hatched coverage keys plus an inline Selected Day strip, a draft-committed 4-digit `Year` jump control, and loading-persistent switches using Daybreak `--ds-*` tokens.

#### Scenario: Exploring a full year across Observed and Edited bases, filters, leap year, and Demo mode
- **WHEN** a person opens `/demo/year/2026`, toggles `Observed` vs `Edited`, switches `Color by` between `Category` and `Project`, toggles `Table only` across a filter or basis change, jumps to leap-year `2024` (366 days), and inspects days or months with unknown or partial coverage
- **THEN** zero ActivityWatch or `/api/*` requests occur in Demo mode, **Observed** and **Edited** totals stay independently labeled and reconcile identically with summed monthly and quarterly buckets, presentation choices survive data reloads, tracking gaps stay visibly distinct from empty/idle days via diagonal hatching and explicit labels, and layouts stay overflow-free across `1440px`, `1024px`, `390px`, and `195px` in light, dark, and custom-accent themes

### Requirement: Keyboard inspection, semantic annual summary tables, and multi-level drill-down
The Yearly view SHALL support keyboard arrow-key navigation across both the 12-month stacked trend and the annual activity heatmap, keep accessible Monthly/Weekly/Daily summary tables reconciling exact annual totals, and support filter-preserving drill-down into Quarter, Month, Week, and Day views with clean return paths.

#### Scenario: Keyboard navigating annual views and drilling into Quarter, Month, Week, and Day
- **WHEN** a person navigates the 12-month trend or annual heatmap with arrow keys, activates **Open quarter**, **Open month in Month view**, **Open week**, or **Open day** while a project/category filter and `Observed` or `Edited` basis are active, and returns via **← Back to <Year>** or browser Back
- **THEN** keyboard focus moves predictably with a visible focus ring distinct from selection, the inline inspector updates immediately, the target Quarter, Month, Week, or Day view opens with device, basis, and filters intact, and returning restores `/year/YYYY` (or `/demo/year/YYYY`) with active filters and basis preserved
