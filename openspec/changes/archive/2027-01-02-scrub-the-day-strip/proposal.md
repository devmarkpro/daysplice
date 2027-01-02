## Why

The strip above Day should be the quickest way to read a day and move around it, but it mostly gets in the way.
Each time label is a button that covers a slice of the strip, and hovering one fills the whole slice with a flat block that hides the activity under it.
The only feedback is a browser tooltip such as "Jump to 10:00", so nothing says what is at that point, how long it lasted or what a click will do.
A click lands proportionally inside a label slice, the keyboard can only reach the five or so label times, and idle, unknown and filtered-out time are hard to tell apart.
Issue #145 collects this.

## What Changes

- Hovering the strip shows a readout with what is under the pointer: the app, site, entry, session or break, its project and category, its clock times and duration, and whether it is outside the filter.
  A thin cursor and a dashed outline mark the target, and nothing fills the strip.
- A click lands on the interval under the pointer, or on the session or break separator in **Sessions**. An uncovered stretch still leads to the next activity.
- The strip becomes one keyboard stop. Arrow keys step between intervals, or between sessions and breaks, Page Up and Page Down move by a label step, Home and End reach the ends, and Enter jumps. Screen readers hear the same description as the readout, and a jump button follows the strip for touch screen readers.
- On a phone, a tap jumps and the readout confirms where in the strip's label row for 2.5 seconds.
- Unknown time keeps the Unknown hatch on the strip, so it reads differently from idle time and from a stretch with nothing recorded.
- The time labels become plain text at the same positions.
- Selecting a stretch and acting on it moves to #156, because it needs batch selection shared between the strip and **Intervals**.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: the Day strip reads out its targets, jumps precisely and offers a single keyboard stop.

## Impact

`src/domain/reviewOverview.ts` gains strip targets, hit testing and readout text, tested without rendering.
`src/client/day-review/DayMap.tsx` replaces its label buttons with a native range input for the keyboard and pointer handling on the strip.
Styles, `docs/DESIGN.md`, the strip tests and the two working Day reference images change.
Contracts, the server, MCP and the CLI don't change.
