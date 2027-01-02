## Why

**Intervals** renders every capture on a day as a full row with about twenty elements.
On a busy day with several thousand short captures, switching to **Intervals** took about a second and a half and ticking a checkbox 150 to 400 ms, and both were as slow before #156.
Since #156 the Day strip selects a stretch that the Intervals batch bar assigns, so people land in **Intervals** on exactly the days where it is slowest.
Issue #159 collects this.

## What Changes

- Rows that aren't on screen skip layout and paint until they scroll into view, except a row that is hovered, focused, expanded, dragged or outlined, which draws its focus ring, pickers, handles or outline outside its box.
- A busy day mounts its first rows at once and the rest in short steps, so the list shows immediately and stays responsive while it fills in.
- The selected row and a row the strip jumps to mount straight away, and returning to a saved scroll position mounts every row first.
- Everything else stays the same: every row ends up in the page, so Tab, find in page and screen readers still reach the whole list.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: a busy day's Intervals list appears quickly and responds to input while it fills in.

## Impact

`TimelineCardList` gains stepped mounting and `DayMap` asks for a far row before it jumps.
`DayReview.module.css` adds the row containment.
Contracts, the server, MCP and the CLI don't change.
