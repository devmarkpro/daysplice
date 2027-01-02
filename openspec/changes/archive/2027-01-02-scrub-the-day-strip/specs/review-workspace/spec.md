## ADDED Requirements

### Requirement: Read the Day strip before jumping
Pointing at the Day strip SHALL show a readout naming what is under the pointer, with its clock times, duration, project and category, and whether it is outside the filter.
The readout SHALL say what a click does, SHALL NOT cover the strip's marks and SHALL hide on Escape or when the pointer leaves.
Hovering SHALL NOT fill any part of the strip.
A stretch with nothing recorded SHALL read as such and say which activity it leads to.

#### Scenario: Point at an interval
- **GIVEN** Code Studio from 09:00 to 09:55 assigned to Atlas and Development
- **WHEN** a person points at it on the strip
- **THEN** the readout reads Code Studio, Atlas · Development, 09:00 – 09:55 · 55m and "Click to jump", and the strip shows a dashed outline without a filled block

#### Scenario: Point at a stretch with nothing recorded
- **GIVEN** nothing recorded from 12:00 to 13:00
- **WHEN** a person points at that stretch
- **THEN** the readout reads "Nothing recorded", 12:00 – 13:00 · 1h and "Click to jump to the next activity"

#### Scenario: Outside the filter
- **GIVEN** the project filter is Atlas and Calendar has no project
- **WHEN** a person points at Calendar on the strip
- **THEN** the readout names Calendar and says it is outside the filter

### Requirement: Jump precisely from the Day strip
Selecting a point on the strip SHALL land on the interval under it, or on its session or break separator in **Sessions**.
The strip SHALL be one keyboard stop whose arrow keys step through the same targets, with Page Up and Page Down moving by a label step, Home and End reaching the ends and Enter jumping.
Its `aria-valuetext` SHALL carry the readout's description.

#### Scenario: Keyboard
- **WHEN** a person tabs to the strip, presses Home and then the Right arrow until Code Studio, and presses Enter
- **THEN** the `aria-valuetext` names each target in turn, and Enter lands on the Code Studio row with the landing outline

#### Scenario: Reach a break separator in Sessions
- **GIVEN** **Sessions** shows a separator for Idle 1h 37m and Unknown 2m from 10:23 to 12:02
- **WHEN** a person steps the strip to it with the arrow keys and presses Enter
- **THEN** the `aria-valuetext` reads "Idle 1h 37m · Unknown 2m, 10:23 to 12:02, 1h 39m" and the separator takes focus with the landing marker

### Requirement: Use the Day strip on touch
On touch, a tap SHALL jump and show the readout for 2.5 seconds without covering the list, in the strip's label row on a phone.
A jump button SHALL follow the strip for touch screen readers, which have no Enter key.

#### Scenario: Phone
- **GIVEN** a 390 px wide touch screen
- **WHEN** a person taps Code Studio on the strip
- **THEN** the list lands on Code Studio, and the readout shows in the strip's label row above it and goes after 2.5 seconds

### Requirement: Tell gaps apart on the Day strip
Unknown time SHALL keep the Unknown hatch on the strip, idle and hidden time SHALL use a solid thin mark and activity outside the filter a faded mark, at the same positions as before.

#### Scenario: Idle next to unknown
- **GIVEN** ten minutes idle followed by ten minutes unknown
- **WHEN** a person opens Day
- **THEN** the idle mark is solid, the unknown mark is hatched, and both keep their positions and the totals
