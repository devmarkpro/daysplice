## Why

On a busy day, a click on the Day strip can land on the interval next to the one the readout names.
The readout takes the pointer's position from pointer events, which keep fractions of a pixel, while the jump takes it from the click, which Chromium rounds down to a whole pixel.
On a Retina screen the pointer usually sits on half pixels, and on a busy day several short intervals share one pixel, so the two can disagree.
Issue #161 collects this.

## What Changes

- A click or tap on the strip jumps from the position where the press was released, the same position the readout used.
- A Shift-click extends the selection to the target the readout names, for the same reason.
- A click that no press came before, such as one a test or an assistive tool sends, still uses its own position.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: a click on the Day strip lands on the target its readout names, even between pixels.

## Impact

`src/client/day-review/DayMap.tsx` takes a click's position from the release that made it.
The strip's unit and browser tests gain a click between pixels.
The domain, contracts, the server, MCP and the CLI don't change.
