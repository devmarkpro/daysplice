## 1. Domain

- [x] 1.1 Add `dayStripTargets` with Sessions rows, uncovered stretches, instant-based hit testing and label steps, tested on a plain day, a folded Sessions day and a fall-back day.
- [x] 1.2 Add `describeStripTarget` for the readout and `aria-valuetext`, tested for intervals, manual entries, gaps, sessions, uncovered stretches, the filter and a repeated hour.

## 2. Strip

- [x] 2.1 Replace the label buttons with plain labels, a native range input, a jump button for touch screen readers and pointer handling on the strip.
- [x] 2.2 Show the readout, the dashed target outline and the cursor line, and the hatched unknown mark, in light and dark.
- [x] 2.3 Show the readout after a tap on touch, and in the label row where the strip sticks to the top.

## 3. Verification

- [x] 3.1 Cover hover, keyboard, click, tap and screen reader text in unit and browser tests, and update the tests that used the label buttons.
- [x] 3.2 Record the design in `docs/DESIGN.md` and update the working Day references through the Linux process.
