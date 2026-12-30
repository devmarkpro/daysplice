# Proposal

## Why

Reviewing one day at a time makes it hard to compare a full week's rhythm, spot overnight work spanning midnight, or reschedule misfiled entries across dates. People need a seven-day shared time grid built on the exact same Observed and Edited calculations so they can compare seven local dates, drill down to Day without losing their place, and move or resize work across dates with reversible undo.

## What Changes

- Add pure weekly timeline calculations in `src/domain/weeklyTimeline.ts` that resolve ISO Monday–Sunday local weeks in the canonical reporting timezone, slice seven-day Observed and Edited timelines into exact local-day columns (handling 23h spring-forward and 25h fall-back DST transitions), link overnight continuations across day boundaries, and compute shared aligned wall-time grid slots and exact daily + weekly totals without rounding before summing.
- Add a `Day` / `Week` workspace switcher in the main Daysplice review shell (`/` and `/demo`) backed by the existing `GET /api/v1/edits/timeline` half-open range query so Week loads all seven days atomically through `DayspliceClient` with zero new ActivityWatch writes.
- Render a shared 7-day time grid with sticky date headers, a sticky left time ruler, visual and accessible overnight continuation markers distinct from separate entries, independent Selected-Day and Weekly Observed/Edited totals, an in-place Selected Interval Inspector (keeping private titles and notes collapsed until expanded), and preserved scroll position, selected interval, and view controls across Day ↔ Week switches.
- Add cross-date move and resize controls (pointer drag across columns and midnight, keyboard day/time moves, exact date/time fields, DST gap/ambiguity explanations, auto-scroll, and atomic undo) in subsequent tasks (#12).

## Capabilities

### New Capabilities

- `weekly-timeline` — seven-day shared time grid over the shared Observed and Edited interval calculations, with sticky headers and ruler, overnight continuation linkage, exact daily and weekly totals across DST and partial/missing data, preserved Day ↔ Week continuity, and cross-date move/resize editing.

### Modified Capabilities

None. The shipped `day-review` and `timeline-editing` specifications remain intact; Day and Week always agree to the exact millisecond on Observed and Edited totals.

## Impact

Adds pure domain weekly slicing and grid-slot math in `src/domain/weeklyTimeline.ts` (exported from `src/domain/index.ts`), extends `useDayReview` and `DayReview` with `Day` / `Week` view state, scroll/selection continuity, `WeekTimelineGrid`, and weekly totals in `DaySummarySidebar`, plus unit, jsdom, and Playwright E2E coverage across dense weeks, DST weeks, overnight continuations, narrow screens, and missing data.
