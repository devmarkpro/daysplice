## MODIFIED Requirements

### Requirement: Jump precisely from the Day strip
Selecting a point on the strip SHALL land on the interval under it, or on its session or break separator in **Sessions**, and a click SHALL land on the target the readout names, even between pixels.
The strip SHALL be one keyboard stop whose arrow keys step through the same targets, with Page Up and Page Down moving by a label step, Home and End reaching the ends and Enter jumping.
Its `aria-valuetext` SHALL carry the readout's description.

#### Scenario: Keyboard
- **WHEN** a person tabs to the strip, presses Home and then the Right arrow until Code Studio, and presses Enter
- **THEN** the `aria-valuetext` names each target in turn, and Enter lands on the Code Studio row with the landing outline

#### Scenario: Reach a break separator in Sessions
- **GIVEN** **Sessions** shows a separator for Idle 1h 37m and Unknown 2m from 10:23 to 12:02
- **WHEN** a person steps the strip to it with the arrow keys and presses Enter
- **THEN** the `aria-valuetext` reads "Idle 1h 37m · Unknown 2m, 10:23 to 12:02, 1h 39m" and the separator takes focus with the landing marker

#### Scenario: Click between pixels
- **GIVEN** the pointer rests a fraction of a pixel past the start of an interval, and the readout names that interval
- **WHEN** a person clicks, or Shift-clicks to extend a selection
- **THEN** the list lands on the interval the readout names, or the selection ends at it, not at the interval before it
