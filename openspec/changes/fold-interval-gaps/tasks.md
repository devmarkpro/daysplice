## 1. Setting

- [ ] 1.1 Add `review.foldGapsUnderSeconds` (whole number 0 to 60, default 1) to `src/contracts/settings.ts` (`appSettingsV1Schema`, the patch schema and its refine), `fixtures/contracts/settings.v1.json`, `src/server/settingsStore.ts` and `src/server/routes/settings.ts`, with contract and route tests for the default, a change, and refusing 61 and 2.5.
- [ ] 1.2 Add the key to `daysplice config get|set|unset` in `src/cli/commands/config.ts` next to `icons.enabled`, with its completion, and document it in `docs/CLI.md`.
- [ ] 1.3 Add **Fold Unknown gaps shorter than** (seconds, 0 folds nothing) to the Settings view in `src/client/settings/`, following the icon settings card, and keep a change in memory in Demo the way the icon settings do.

## 2. Domain

- [x] 2.1 Make `isFoldedGap(span, foldBelowMs)` and `foldedGaps(spans, foldBelowMs)` in `src/domain/foldedGaps.ts` take the limit, fold only `missing-window-data` Unknown, and keep pieces with `continuesBefore` or `continuesAfter`. Extend `tests/domain/foldedGaps.test.ts` for a limit of 0 and 10 seconds and for `missing-idle-status`.
- [ ] 2.2 Add `intervalStripRows(spans, foldBelowMs)` in `src/domain/dayStrip.ts`: one row per shown span, widen `DayStripRow.kind` to include `"interval"`, and carry a `seam` flag so a kept watcher seam still gets no keyboard stop. Test in `tests/domain/dayStrip.test.ts` that a jump into folded time lands on the next shown row and that stops skip folded gaps.
- [ ] 2.3 Give `stripSpanBounds` in `src/domain/dayStripSelection.ts` the fold limit and treat a folded gap like a seam. Test in `tests/domain/dayStripSelection.test.ts` that a stretch across a 400 ms gap counts two intervals and makes one band.

## 3. Intervals, strip and selection

- [ ] 3.1 In `src/client/day-review/DayReview.tsx`, read the setting, keep **Show gaps** for the visit, work out `foldBelowMs` (0 while shown), and pass it to `TimelineCardList`, `DayMap` and `SessionReview`. Choosing **Show gaps** clears `dayScrollYRef`, like `changeScale`, and keeps the row at the top of the list in view. Choosing **Fold gaps** drops folded gaps from the Day selection.
- [ ] 3.2 In `src/client/day-review/TimelineCardList.tsx`, keep `rows` over every span, skip rendering a folded row unless it is the selected interval, put `data-span-index` on each row's `li`, skip folded gaps in Shift-click ranges, and move a gesture drop marker off a folded row to the next shown row, or to the bottom of the previous one at the end of the day.
- [ ] 3.3 Show the line above the rows when gaps are folded or shown, for example "1,874 gaps under a second folded, 2s in all", with a **Show gaps** or **Fold gaps** button in the `gapActionButton` style, at least 44 px tall on touch. The label names the action, with no `aria-pressed`.
- [ ] 3.4 In `src/client/day-review/DayMap.tsx`, build Intervals targets from `intervalStripRows` while `foldBelowMs` is above 0, pass the limit to `stripSpanBounds`, and find the jump's row by `data-span-index` instead of its position. Update the fake panels in `tests/client/DayMap.test.tsx` and `tests/client/DayMapSelection.test.tsx` to carry the attribute.
- [ ] 3.5 Pass the limit to `stripSpanBounds` in `src/client/day-review/SelectionBatchBar.tsx` and count only rows the list shows, and change "See Intervals for raw evidence" in `src/client/day-review/SessionReview.tsx` to mention **Show gaps**.

## 4. Verification

- [ ] 4.1 Cover every scenario in unit tests that fail without the change: folding at 1 and 10 seconds, **Show gaps** across days, the gaps that keep their cards, revealing a folded gap from **Inspect** and **Find time**, a jump and a selection past a 400 ms gap, and folding after ticking a gap.
- [ ] 4.2 Add one-millisecond seams between the captures in `e2e/busy-intervals.spec.ts`, and add a browser test for the line, **Show gaps**, a strip jump into folded time and the setting changed in Settings.
- [ ] 4.3 Record the line, the setting and the strip behaviour in `docs/DESIGN.md`, check the line in light and dark on desktop and a 390 px phone with the Fragmented day workload at `/design/controls?sample=fragmented`, and run `npm run check`.
