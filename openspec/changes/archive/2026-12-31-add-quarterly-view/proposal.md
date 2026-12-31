# Change: Add Quarterly view for 3-month trends and project/category allocation (#66)

## Why

At a ~90-day quarterly horizon (`YYYY-Q1`–`YYYY-Q4`, 90–92 calendar days across 3 months and ~13–14 ISO weeks), raw daily tables bury the story. A person reviewing a quarter wants to compare the 3 calendar months side by side, trace week-by-week momentum across the quarter, see how category and project share shifted from month 1 to month 3, spot partial or unknown coverage gaps honestly, and drill directly into **Month**, **Week**, or **Day** views with filters intact.

Issue #66 builds the dedicated **Quarterly view** (`QuarterHorizonView`) on top of the long-range rollup foundation (#64) and shared horizon primitives introduced in #65.

## What Changes

- **Pure domain Quarterly model** (`src/domain/quarterView.ts`, exported from `src/domain/index.ts`):
  - Builds 3-month comparison cards with exact stacked category/project segments, honest month-over-month deltas (`null` percentage when baseline is zero), ~13–14 clipped weekly momentum buckets with round-hour axis scaling (`computeNiceDurationAxis`), a 3-month category/project allocation shift matrix (`M1 → M3` share delta in percentage points when both endpoints are active), exact DST transition hours (including 23h/23.5h/24.5h/25h), and traceable quarter rhythm statistics (`busiestMonth`, `busiestWeek`, `averageActiveWeekMs`, `averageActiveDayMs`).
- **Shared horizon visual helpers** (`src/client/horizons/HorizonRollupShared.tsx`):
  - Moves reusable `HorizonStackedStrip` and `HorizonSegmentList` helpers into `HorizonRollupShared.tsx` so `MonthHorizonView` and `QuarterHorizonView` (plus future Year/Custom views) share zero-duplication visual building blocks.
- **Specialized Quarterly view UI** (`src/client/horizons/QuarterHorizonView.tsx`, `QuarterHorizonView.module.css`, `src/client/styles/tokens.css`, `src/client/horizons/HorizonRollupFoundation.tsx`):
  - Quarter controls bar with range metadata, exact DST chips, draft-committed `Year` + `Q1..Q4` jump form (`0002..9998`), and loading-persistent `Color by: Category | Project` and `Charts + table | Table only` inset switches.
  - **3-Month Comparison Columns**: side-by-side cards (stacking cleanly on mobile) with active totals, month share, MoM delta, proportional stacked category/project strips, top-3 mix, coverage gap honesty, and direct **`Open month`** drill-down buttons.
  - **13-Week Momentum Trend Chart + Inline Selected Week Inspector**: keyboard-navigable stacked column chart (`ArrowLeft`/`ArrowRight`/`Home`/`End`, roving `tabIndex`, `--ds-soft-accent` selection tint + distinct `--ds-focus-ring`), diagonal-hatched caps on partial/unknown/missing-watcher weeks, and an inline Selected Week Inspector with Categories/Projects breakdowns and **`Open week in Week view`**, **`Open month`**, and **`Open start day`** actions.
  - **3-Month Allocation Shift Matrix**: semantic table comparing each category or project's duration and share across Month 1, Month 2, and Month 3 with traceable `M1 → M3` share shifts.
  - Accessible semantic **Weekly / Monthly / Daily** summary tables and shared **Categories / Projects / Apps & sites** breakdown cards.
- **Verification & documentation**:
  - Update `docs/DESIGN.md`, add domain unit tests (`tests/domain/quarterView.test.ts`), React UI tests (`tests/client/quarterView.ui.test.tsx`), Playwright E2E tests (`e2e/quarterly-view.spec.ts`), and inspect synthetic light/dark/custom-accent desktop and phone screenshots.

## Impact

- Affected specs: new `quarterly-view` capability spec (`openspec/specs/quarterly-view/spec.md`).
- Affected code: `src/domain/quarterView.ts`, `src/domain/index.ts`, `src/client/horizons/*`, `src/client/styles/tokens.css`, `docs/DESIGN.md`, `tests/domain/quarterView.test.ts`, `tests/client/quarterView.ui.test.tsx`, `e2e/quarterly-view.spec.ts`.
- API / persistence / privacy impact: zero new API routes, zero SQLite changes, zero private window titles/URLs/notes exposed.
