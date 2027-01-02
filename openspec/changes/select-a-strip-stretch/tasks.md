## 1. Domain

- [ ] 1.1 Add `stripStretch`, `selectionBands` and `stripSpanBounds` in `src/domain/dayStripSelection.ts`, tested for Intervals, a folded Sessions day, watcher seams, a stretch with nothing recorded and a dense day.
- [ ] 1.2 Add `describeStripSelection` for the readout and the status message, tested for counts, active time, the filter, an empty stretch and a repeated hour.

## 2. Selection

- [ ] 2.1 Move the batch selection up to `DayReview`, scoped to mode, basis, device and day, and make `TimelineCardList` controlled.
- [ ] 2.2 Extract `SelectionBatchBar` with **Add entry** for a selection with no activity, and keep it below the sticky strip on a phone.
- [ ] 2.3 Add the Sessions notice with **Assign in Intervals** and **Clear**.

## 3. Strip

- [ ] 3.1 Add the drag, Shift-click and Shift-key paths to `DayMap`, with Escape, the touch rules, Observed and the status message.
- [ ] 3.2 Draw the selected range and the drag readout in light and dark, at desktop and phone widths.

## 4. Verification

- [ ] 4.1 Cover the scenarios in unit and browser tests on `/demo`, including Undo for the whole batch and unchanged totals before applying.
- [ ] 4.2 Record the design in `docs/DESIGN.md` and update the working Day references if they change.
