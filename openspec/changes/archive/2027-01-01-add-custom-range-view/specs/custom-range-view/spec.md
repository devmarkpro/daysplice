# custom-range-view Specification

## Purpose

Provide an adaptive Custom date range view (`/custom/YYYY-MM-DD/YYYY-MM-DD` and `/demo/custom/YYYY-MM-DD/YYYY-MM-DD`) over bounded long-range rollups so a person can pick any valid 1–366-day slice using date inputs or presets, automatically inspect it at daily, weekly, or monthly granularity with exact Observed/Edited conservation, export privacy-safe rollup CSVs or open short spans in Reports, and drill directly into Day, Week, Month, or Quarter views with filters preserved.

## ADDED Requirements

### Requirement: Pure adaptive custom-range model, presets, and privacy-safe rollup CSV
The domain layer SHALL transform any 1–366-day custom rollup into a pure `CustomViewModel` classifying Short (`1..35d` → Daily), Medium (`36..120d` → Weekly), and Long (`121..366d` → Monthly) tiers with exact millisecond conservation across daily, weekly, and monthly bucket series, safe preset generators, DST and leap-day awareness, and formula-guarded privacy-safe rollup CSV serialization without Node or DOM dependencies.

#### Scenario: Building adaptive models, presets, and CSV exports across single-day, cross-year, leap-year, DST, and empty custom ranges
- **WHEN** `buildCustomViewModel`, `computeCustomRangePresets`, and `serializeRollupCsv` run on a single-day span (`1d`), a 14-day sprint (`14d`, Short/Daily), a 60-day phase spanning a DST transition (`60d`, Medium/Weekly), a 200-day cross-year/leap-year span (`200d`, Long/Monthly), and an empty custom range in both `"category"` and `"project"` color modes
- **THEN** `tier` and `recommendedGranularity` transition cleanly at `35`/`36` and `120`/`121` days, daily/weekly/monthly series and their stacked segments each conserve exact `filteredActiveMs`, presets stay within safe years `0002..9998` and `<= 366` days, an empty range yields `null` peak/average stats, and `serializeRollupCsv` escapes formula triggers while reconciling summed active milliseconds with zero private window titles or URLs

### Requirement: Accessible custom date-range controls, presets, inline validation, and adaptive visual workspace
The Custom view SHALL keep keyboard-accessible `Custom start date` and `Custom end date` inputs, preset buttons, inline range validation errors (including `start <= end` and `<= 366` day guardrails), an explicit active-granularity label and override switch, loading-persistent `Color by` and display toggles, privacy-safe **Export CSV**, and **Open in Reports** (for spans `<= 336` elapsed hours) above loading boundaries using Daybreak `--ds-*` tokens.

#### Scenario: Exploring custom ranges with presets, invalid-range guardrails, Observed/Edited separation, CSV export, and Demo mode
- **WHEN** a person opens `/demo/custom/2026-02-15/2026-03-20`, tests inverted dates (`end < start`) and `> 366`-day spans, selects presets (`Last 7 days`, `Last 90 days`, `Previous month`, `Year to date`), switches `Observed` vs `Edited`, toggles `Color by` and `Table only` across reloads, exports CSV, and opens a `<= 14`-day span in Reports
- **THEN** invalid ranges show a clear inline alert without crashing and recover via date edits, **Swap dates**, or presets, zero `/api/*` requests occur in Demo mode, **Observed** and **Edited** totals stay independently labeled and separated, active granularity adapts automatically with clear labeling, coverage gaps stay visually distinct via diagonal hatching, and layouts remain overflow-free at `1440px`, `1024px`, `390px`, and `195px` in light, dark, and custom-accent themes

### Requirement: Keyboard bucket inspection, semantic summary tables, and filter-preserving drill-down
The Custom view SHALL support keyboard arrow-key navigation across the active stacked trend chart (`Daily`, `Weekly`, or `Monthly`), render an inline Selected Bucket Inspector plus accessible Daily/Weekly/Monthly summary tables reconciling exact totals, and support direct drill-down to Day, Week, Month, and Quarter views with device, basis, filters, and custom-range return paths preserved.

#### Scenario: Keyboard navigating adaptive buckets and drilling into Day, Week, Month, or Quarter with return
- **WHEN** a person navigates the adaptive stacked bar chart with arrow keys (`ArrowLeft`/`ArrowRight`/`Home`/`End`), triggers **Open day**, **Open week**, **Open month**, or **Open quarter** while a project/category filter and `Observed` or `Edited` basis are active, and returns via **← Back to <Custom Range>** or browser Back
- **THEN** keyboard focus moves predictably with a distinct focus ring, the inline inspector updates immediately, the target view opens with device, basis, and filters intact, and returning restores `/custom/<start>/<end>` (or `/demo/custom/<start>/<end>`) with exact start/end dates, active filters, and basis preserved
