# Change: Add Monthly view for month-at-a-glance review and drill-down (#65)

## Why

The long-range rollup foundation (#64) established `GET /api/v1/reports/rollup`, `/month/YYYY-MM` navigation, and accessible tables, but a plain tabular list makes it hard to scan weekly rhythms, spot busy stretches, compare weekdays against weekends, or see how category and project allocation shifted across an entire 28–31-day calendar month.

Issue #65 adds a dedicated, Daybreak-faithful **Monthly view** so a person can understand a calendar month at a glance across days, weeks, projects, and categories, inspect any individual day in place, and jump directly into **Day** or **Week** view with active filters preserved and a clean one-click return path.

## What Changes

- **Pure domain Monthly calendar and stacked-breakdown model** (`src/domain/monthView.ts`, exported from `src/domain/index.ts`):
  - Builds Monday–Sunday calendar week rows (4, 5, or 6 rows depending on month length 28/29/30/31 and first weekday) with out-of-month padding cells, weekly clipped subtotals, DST 23h/25h day markers, intensity ratios, exact stacked category/project segments per day and per week, and traceable month rhythm statistics (peak day, busiest week, active-day average or `null` when empty).
- **Shared horizon rollup primitives** (`src/client/horizons/HorizonRollupShared.tsx`):
  - Extracts reusable coverage summary banner, 5 independent totals cards, proportional-bar Categories / Projects cards, grouped Apps & sites card (`groupDenseReportItems`), and semantic period tables so Monthly view (and upcoming Quarter/Year/Custom views) share one zero-duplication foundation.
- **Specialized Monthly view UI** (`src/client/horizons/MonthHorizonView.tsx`, `src/client/horizons/MonthHorizonView.module.css`):
  - Month controls bar with `Color by: Category | Project`, `View: Calendar + trend | Table only`, direct `YYYY-MM` month selector, and DST day indicator when applicable.
  - Interactive Monday–Sunday **Month Calendar Grid** paired with a right-hand **Weekly Subtotals Rail** on desktop (and a zero-overflow 7-column compact calendar + stacked weekly subtotal cards below `720px` and at `195px` zoom).
  - Full keyboard grid navigation (`ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`/`Home`/`End`, roving `tabIndex`, distinct selection outline vs keyboard focus ring).
  - Inline **Selected Day Inspector** showing active/idle/unknown/manual/hidden totals, coverage state, day category & project breakdowns, and direct **`Open day in Day view`** / **`Open week in Week view`** buttons.
  - Synced **Daily Stacked Breakdown Trend Chart** displaying 28–31 proportional vertical columns in stable `--ds-color-*` tokens, exact tabular hour ticks, diagonal-hatched unknown/partial markers, category/project legend, and keyboard-focusable selection synced with the calendar grid.
  - Semantic accessible **Daily** and **Weekly** summary tables mirroring every visual total to the millisecond.
- **Clean drill-down return banner** (`src/client/day-review/DayReview.tsx`):
  - Drilling from a long-range horizon (such as Month) into **Day** or **Week** carries active device, basis, project, and category filters and renders a `← Back to <Horizon label>` return banner alongside native browser Back/Forward.
- **Documentation & verification**:
  - Update `docs/DESIGN.md` with Monthly view design decisions, add domain unit tests (`tests/domain/monthView.test.ts`), React UI tests (`tests/client/monthView.ui.test.tsx`), Playwright E2E tests (`e2e/monthly-view.spec.ts`), and inspect synthetic light/dark/custom-accent desktop and phone screenshots.

## Impact

- Affected specs: new `monthly-view` capability spec (`openspec/specs/monthly-view/spec.md`).
- Affected code: `src/domain/monthView.ts`, `src/domain/index.ts`, `src/client/horizons/*`, `src/client/day-review/DayReview.tsx`, `docs/DESIGN.md`, `tests/domain/monthView.test.ts`, `tests/client/monthView.ui.test.tsx`, `e2e/monthly-view.spec.ts`.
- API / persistence / privacy impact: zero new API routes, zero SQLite changes, zero raw private titles/URLs/notes exposed.
