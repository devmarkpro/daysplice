## Context

A click starts and ends a possible drag before selecting the interval.
The pointer session already lives in a ref, but a second flag renders the timeline twice just to install and remove listeners.
Week also searches the original spans for each visible placement and formats every wall time again, including repeated-hour disambiguation.

## Decisions

- Read the pointer session from the existing ref when handling Escape and scrolling. Keep active previews in state so a real drag or keyboard nudge still updates the screen.
- Reuse Day times while their bounds and zone are unchanged. Prepare Week labels with the grid and index the original intervals once so overnight drags retain both endpoints.
- Keep rows mounted for keyboard navigation, strip jumps and browser search. Avoid a second scrolling container or a fixed row height that breaks expanded details.

## Verification

Use the built client with 480 one-minute intervals on Monday and 80 six-minute intervals on each remaining day.
Measure pointer-down and click to the second animation frame separately.
Check formatting work instead of enforcing machine-specific timing in CI.
