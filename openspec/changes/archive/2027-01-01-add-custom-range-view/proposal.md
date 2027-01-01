# Proposal: Add Custom date range view with adaptive detail granularity (#68)

## Why

People regularly need to review arbitrary time spans that do not align cleanly with a single calendar month, quarter, or year—such as a 2-week sprint, a 6-week project phase, Last 30 days, Last 90 days, a cross-year release window, or Year-to-date. The foundation in #64 introduced `/custom/YYYY-MM-DD/YYYY-MM-DD` routing and bounded rollups, but currently renders only a generic fallback table without presets, adaptive visual trends, bucket inspection, or CSV export / Reports hand-off.

## What Changes

- **Pure Custom range domain model (`src/domain/customView.ts`)**:
  - Classifies any valid `1..366`-day range into three explicit adaptive tiers aligned with `selectAdaptiveRollupGranularity`: **Short (`1..35` days → Daily)**, **Medium (`36..120` days → Weekly)**, and **Long (`121..366` days → Monthly)**.
  - Computes keyboard-accessible presets (`Last 7 days`, `Last 14 days`, `Last 30 days`, `Last 90 days`, `Previous month`, `Year to date`) clamped to safe rollup years (`0002..9998`) and `<= 366` days in the reporting timezone.
  - Builds exact, millisecond-conserving daily, weekly, and monthly stacked bucket series with nice duration axes, peak/average rhythm metrics, DST transition day metadata, leap-day badge awareness, and explicit coverage-gap flags.
  - Serializes privacy-safe, formula-injection-guarded Rollup CSV exports (`serializeRollupCsv`) for any active granularity (`day`, `week`, or `month`) reusing `escapeCsvCell` from `src/domain/reportCsv.ts`.
- **Specialized Custom range UI (`src/client/horizons/CustomHorizonView.tsx`, `CustomHorizonView.module.css`)**:
  - Keeps date pickers (`Custom start date`, `Custom end date`), preset buttons, inline validation errors (with a 1-click **Swap dates** action when `end < start`), adaptive granularity badge (`Auto: Daily / Weekly / Monthly` + manual override), loading-persistent `Color by` & display switches, **Export CSV**, and **Open in Reports** (for spans `<= 14` days) above loading/error boundaries.
  - Renders an adaptive keyboard-navigable `HorizonStackedBarChart` paired with an inline **Selected bucket details** inspector (Day, Week, or Month drill-down), a **Monthly overview strip** when a Medium/Long range spans `>= 2` calendar months, accessible Daily/Weekly/Monthly summary tables, and shared Categories/Projects/Apps & sites breakdowns.
- **Verification & docs**:
  - Domain unit tests (`tests/domain/customView.test.ts`), React UI tests (`tests/client/customView.ui.test.tsx`), Playwright E2E tests (`e2e/custom-range-view.spec.ts`), synthetic screenshot review, and `docs/DESIGN.md` updates.

## Impact

- Closes #68 and completes the extended time-horizons milestone (#64–#68).
- Preserves all architectural boundaries (`src/domain/` pure TypeScript, zero direct `fetch`, zero raw private window titles/URLs in rollup rendering or CSV exports, and zero `/api/*` requests in Demo mode).
