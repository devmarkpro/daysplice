## Why

The Day strip now reads out and jumps to what is under the pointer, but acting on a stretch of the day still means ticking rows one by one in **Intervals**.
Assigning a whole morning to one project is a common correction, and the strip already shows where that morning is.
Batch selection lives inside the Intervals list, so the strip can't reach it, and **Sessions** has no way to assign more than one session at once.
Issue #156 collects this.

## What Changes

- Dragging across the strip, Shift-clicking a second point or pressing Shift with the arrow keys on the strip selects every interval in that stretch.
  The stretch snaps to the strip's targets, so it never cuts an interval in half, and a new stretch replaces the selection.
- The strip shows the selected intervals as bands, and the row checkboxes in **Intervals** tick to match.
  Ticking or clearing rows changes the bands, so the two stay in sync both ways.
- The existing Intervals batch bar assigns the selection, and Undo reverts the whole batch.
- In **Sessions**, the strip selects the same intervals and a notice offers **Assign in Intervals**, because Sessions pins one session at a time.
- A selection with no activity, only idle, unknown or hidden time, offers **Add entry** for its times.
- Escape cancels a drag, hides the readout and then clears the selection. Selecting changes nothing until the person applies an assignment.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: the Day strip selects a stretch of intervals that the Intervals batch bar assigns.

## Impact

`src/domain/dayStrip.ts` gains stretch selection, selection bands and the stretch description, tested without rendering.
The Intervals batch selection moves from `TimelineCardList` up to `DayReview`, and its batch bar becomes `SelectionBatchBar`.
`DayMap` gains the drag, Shift-click and Shift-key paths, the bands and a status message, and **Sessions** gains the notice.
Styles, `docs/DESIGN.md` and the tests change.
Contracts, the server, MCP and the CLI don't change.
