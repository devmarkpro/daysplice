## Context

The Day strip hit-tests a fraction of its width to find a target.
The readout gets that fraction from `pointermove`, and a jump or Shift-click from `click`.
In Chromium, pointer events report `clientX` with fractions of a pixel, and `click` reports it truncated to a whole pixel, even though it is also a `PointerEvent`.

## Goals / Non-Goals

**Goals:**

- A click lands on the target the readout names, at any pointer position.

**Non-Goals:**

- Changing how targets are built, or making a target easier to hit when it is narrower than a pixel.

## Decisions

### Take the position from the release

A primary-button `pointerup` records its `clientX`, and the click that follows in the same task uses it.
The record is dropped when that task ends, and the click only uses one within a pixel of its own position, so a click that no press came before, such as one from a test or an assistive tool, uses its own position.
`pointerdown` would work as well for a click, but the release is where the press ended, which is what the click reports too.

Alternative: hit-test in whole pixels everywhere, including the readout.
That makes the two agree, but it throws away the precision a Retina screen gives, and a busy day needs it most.

## Risks / Trade-offs

- Another browser could round a click differently. The recorded release doesn't depend on that, and the fallback keeps a click without a release working.
