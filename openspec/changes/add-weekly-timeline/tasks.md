# Tasks

## 1. Weekly shared time grid and Day-Week continuity (#11)

- [x] 1.1 Implement pure weekly domain helpers in `src/domain/weeklyTimeline.ts` (`getLocalWeekDates`, `getLocalWeekRange`, `sliceWeeklyEditedTimeline`, `buildWeeklyTimeGrid`) handling ISO Monday–Sunday weeks, exact daily and weekly Observed/Edited totals, overnight continuation linkage vs. separate entries, and spring-forward / fall-back DST slot alignment, with unit tests.
- [x] 1.2 Extend `useDayReview`, `DayReview`, and `DaySummarySidebar` with `Day` / `Week` view switching, atomic 7-day timeline loading through `DayspliceClient`, selected-interval and per-view scroll continuity, and independent Selected-Day + Weekly Observed/Edited totals.
- [x] 1.3 Build `WeekTimelineGrid` with sticky date headers, sticky left time ruler, overnight continuation styling/linkage, privacy-preserving Selected Interval Inspector (titles/notes hidden until expanded), narrow-screen horizontal scrolling, and honest empty/missing-watcher/partial-coverage states.
- [x] 1.4 Verify daily and weekly totals across DST (spring-forward and fall-back), dense weeks, overnight continuations, narrow screens (1440/1024/390 px), contrast, reduced motion, and missing data with Vitest and Playwright E2E tests plus inspected synthetic screenshots.

## 2. Cross-date move and resize across columns and midnight (#12)

- [ ] 2.1 Add cross-date column move (preserving exact elapsed duration) and midnight-crossing edge resize on `WeekTimelineGrid` with live two-date destination/conflict previews, auto-scroll, Escape/pointer cancel, and atomic undo.
- [ ] 2.2 Add equivalent keyboard day/time move controls, exact date/time field integration, and explicit nonexistent/ambiguous DST time explanations.
- [ ] 2.3 Verify both Week and Day views refresh consistently with zero duplicate or lost entries across reload and undo with Vitest and Playwright E2E tests.
