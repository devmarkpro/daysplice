## Context

#145 turned the Day strip into a scrubber: one native range input for the keyboard, an `aria-hidden` pointer surface for the mouse and touch, and domain targets that match the rows in **Intervals** or **Sessions**.
Batch selection exists only inside `TimelineCardList`, as a set of row keys with Shift-click ranges and a sticky batch bar built on `planRangeSelection`.
**Sessions** assigns one session at a time, and that bar pins a suggested session as a Work Block or updates a saved block's own fields.
A batch can carry at most one `pinWorkBlock` or `updateWorkBlock`, so several sessions can't be pinned in one write.

## Goals

- Select a stretch from the strip with a drag, with Shift-click and with Shift and the arrow keys, on desktop and on a phone.
- Keep one selection that the strip and the Intervals checkboxes both show and both change.
- Assign the selection through the existing Intervals batch bar, with one Undo for the batch.
- Offer **Add entry** for a selection with no activity.
- Change nothing until the person applies an assignment.

## Alternatives

### A. Switch to Intervals as soon as the strip selects in Sessions

It reuses everything, but changing the layout under the pointer is a surprise.

### B. Assign several sessions from Sessions

The shared bar would assign a stretch of sessions in place.
A session bar pins the session as a Work Block, and a batch holds one pin, so a multi-session bar would have to write plain interval overrides instead.
Those overrides win over a block's own fields, so two bars in one view would write different kinds of change, and Work Block slices don't line up with whole intervals.
This would need a contract change and its own design.

### C. One selection of Intervals rows, lifted to Day review (chosen)

The selection stays a set of Intervals row keys and moves up to `DayReview`.
The strip selects the intervals inside a stretch, paints the selected intervals as bands, and the Intervals batch bar assigns them.
In **Sessions** the strip selects the same intervals, and a notice at the top of the list offers **Assign in Intervals**, so assigning many intervals happens in one place and Sessions keeps pinning one session at a time.

## Decisions

### The selection lives in Day review

`DayReview` holds the selected row keys, tagged with the mode, basis, device and day they belong to.
Another day, device, basis or mode starts empty without an effect, and switching between **Sessions** and **Intervals** keeps the selection.
`TimelineCardList` becomes controlled for batch selection and keeps its own Shift-click anchor.
Only the day view in Edited with editing available can select.
The keys are `getTimelineRowKey`, the Intervals row keys, which differ from the `entry:` selection keys that the landed row and Sessions members use.

### Stretches snap to targets

`stripStretch` in `src/domain/dayStripSelection.ts` takes two targets and selects each interval whose midpoint lies between the earlier start and the later end.
In **Sessions** the targets are sessions and breaks, so a stretch takes whole sessions and the flickers folded between them.
The selection is made of whole intervals, so a capture that a Work Block slices between two sessions is selected whole, as its row in **Intervals** is.
Watcher seams are never selected.
A stretch that holds only unrecorded time selects nothing.
`selectionBands` joins selected intervals that follow each other with only unrecorded time or a seam between them into the bands the strip paints.

### Input

- A new strip selection replaces the current one, like a Shift range in a file list.
- A drag on the pointer surface selects from the target where it started to the one under the pointer, and the release commits it without jumping.
  A mouse starts a drag after 4 px, and touch after 10 px of mostly sideways movement.
  The surface sets `touch-action: pan-y pinch-zoom` and `user-select: none`, so a vertical swipe still scrolls and Shift-click never selects page text.
  A browser-cancelled pointer ends the drag without selecting.
- Shift-click selects from the anchor to the clicked target.
  The anchor is where the last drag started or the last jump landed, or the keyboard position.
- Shift with the arrow keys, Page Up, Page Down, Home or End extends from where the first Shift move started, and the slider's value follows the moving end.
  A plain move only moves the position and resets the anchor.
- Escape during a drag cancels it.
  On the focused strip, Escape first hides the readout, as #145 does, and once the readout is hidden it clears the selection.
  A plain click or tap still jumps and keeps the selection.
- Observed has no selection: a drag does nothing and Shift-click jumps.

Dragging is never the only path.
The Intervals checkboxes select without dragging on any device, and the keyboard selects with Shift.

### What the person sees and hears

- The band is a light apricot fill, `--ds-strip-range-fill`, inside a 2 px apricot edge with a surface halo, so it stays visible over an apricot manual entry in Tool colours and over the Unknown hatch.
  It is drawn over the marks like a chart brush and named the selected range, apart from the landed interval's outline.
- While dragging, the readout shows the stretch, how many intervals and how much active time it holds, and "Release to select".
  In Edited the pointer readout's hint becomes "Click to jump, drag to select".
- One `role="status"` message says what the strip did, such as "3 intervals selected, 08:30 to 09:55, 1h 15m active", and how many of them are outside the filter.
  A pointer selection announces at once, and Shift with the arrow keys announces after a short pause so it doesn't talk over `aria-valuetext`, which adds "in the selection" for a target inside it.

### Acting on the selection

- The sticky batch bar moves out of `TimelineCardList` into `SelectionBatchBar`, with the stretch's times in its scope label when the selection is one band.
- When the selection is one band of idle, unknown or hidden time, with no activity and no entries, the bar offers **Add entry** for the band's times through `onCreateFromSpan`.
- In **Sessions**, a notice at the top of the list shows the selection with **Assign in Intervals**, which switches the layout and keeps it, and **Clear**.
  It says why: Sessions pins one session at a time.
- Where the strip sticks to the top of a phone, the sticky bar sits just below it, using the strip's height from a custom property on the Day panel.

## Risks

- Moving the selection up re-renders both lists when it changes.
  The rows already memoize, and the selection only changes on input.
- A drag on a touch screen competes with scrolling.
  `touch-action`, the sideways threshold and `pointercancel` keep a vertical swipe a scroll.
- A whole-day drag on a busy day can exceed the 200-run batch limit.
  The bar already says so and disables Apply.
- An edit such as a split or a merge can remove selected keys.
  The selection ignores keys that are no longer present, as the Intervals list does today, and an assignment keeps them.
- I can't check VoiceOver or TalkBack on a device here, so whether they pass Shift with the arrow keys to a range input is open.
  The checkboxes don't depend on it.
