## ADDED Requirements

### Requirement: Fold short gaps in Intervals
**Intervals** SHALL show no card for an Unknown interval with no window data that is shorter than the fold setting and doesn't continue across midnight, unless it is the selected interval, without changing any total.
A line SHALL say how many gaps are folded and how long they are together, with a control that shows them and folds them again for the visit.
While gaps are folded, the Day strip SHALL give them no target or selection of their own.

#### Scenario: Fold a seam between captures
- **GIVEN** the fold setting at 1 second, Notebook from 09:00:00 to 09:00:08, one millisecond of Unknown time with no window data, and Terminal from 09:00:08.001 to 09:00:16
- **WHEN** a person opens **Intervals**
- **THEN** Notebook and Terminal are next to each other with no Unknown card between them, a line says one gap under a second is folded, and the Unknown total still includes the millisecond

#### Scenario: Fold longer gaps with a higher setting
- **GIVEN** the fold setting at 10 seconds and 4 seconds of Unknown time with no window data between Notebook and Terminal
- **WHEN** a person opens **Intervals**
- **THEN** the 4 seconds have no card and the line says one gap under 10 seconds is folded

#### Scenario: Show the folded gaps
- **GIVEN** **Intervals** with folded gaps
- **WHEN** a person chooses **Show gaps**, opens another day, and then chooses **Fold gaps**
- **THEN** each gap's Unknown card appears in place, the other day shows its gaps too, and **Fold gaps** folds them again

#### Scenario: Keep gaps that aren't noise
- **GIVEN** the fold setting at 1 second, two seconds of Unknown time at 10:00, half a second of Unknown time with window captures but no idle status at 11:00, and half a second of Unknown time at 23:59:59.5 that continues into the next day
- **WHEN** a person opens **Intervals**
- **THEN** all three keep their Unknown cards

#### Scenario: Reveal a folded gap
- **GIVEN** a break of 5 minutes of Idle time and 400 milliseconds of Unknown time with no window data
- **WHEN** a person chooses **Inspect** on the 400 milliseconds in **Sessions**, or **Show in timeline** on it in **Find time**
- **THEN** **Intervals** shows that gap's card selected and focused, and the other folded gaps stay folded

#### Scenario: Jump and select past a folded gap
- **GIVEN** **Intervals** with 400 milliseconds of folded Unknown time just before Terminal
- **WHEN** a person clicks the strip inside the folded time, and then drags across the strip from Notebook to Terminal
- **THEN** the list lands on Terminal with the landing outline, and the selection ticks Notebook and Terminal, counts two intervals and draws one band

#### Scenario: Fold after ticking a gap
- **GIVEN** **Show gaps** chosen and a stretch from Notebook to Terminal selected, including the gap between them
- **WHEN** a person chooses **Fold gaps**
- **THEN** the batch bar counts two intervals and keeps its stretch label

## MODIFIED Requirements

### Requirement: Fold gaps between Day sessions
Day sessions SHALL show Idle and Unknown time between sessions as a slim separator with its kind and duration instead of a session row, with one separator for adjacent gaps.
A break of an hour or more SHALL show its start and end times on a taller separator.
A gap in which neither Idle nor Unknown time reaches a second SHALL NOT get a separator, whatever the Intervals fold setting.
The separators SHALL NOT change totals, **Find time** or the review queue.

#### Scenario: A short break
- **GIVEN** a session ending at 10:00, 13 minutes of Idle time and a session starting at 10:13
- **WHEN** a person opens Day sessions
- **THEN** one slim separator reads "Idle 13m" between the two sessions, and the work session count and active total don't change

#### Scenario: Adjacent gaps
- **GIVEN** 12 minutes of Idle time, 19 seconds of Unknown time and 3 more minutes of Idle time between two sessions
- **WHEN** a person opens Day sessions
- **THEN** one separator reads "Idle 15m · Unknown 19s"

#### Scenario: A sub-second Unknown gap
- **GIVEN** 400 milliseconds of Unknown time between two sessions
- **WHEN** a person opens Day sessions
- **THEN** no separator appears between them, the Unknown total still includes the 400 milliseconds, and neither session lists "<1s unknown"

#### Scenario: The night before the first session
- **GIVEN** Idle time from 00:00 to 04:12 before the first session
- **WHEN** a person opens Day sessions
- **THEN** a taller separator reads "Idle 4h 12m" with 00:00 and 04:12 in its time column

### Requirement: Select a stretch on the Day strip
In Edited, dragging across the Day strip, Shift-clicking a second point or pressing Shift with the arrow, Page Up, Page Down, Home or End keys on it SHALL select every interval whose midpoint lies in the stretch between the two targets, replacing the current selection.
Watcher seams and folded gaps SHALL NOT be selected, and selecting SHALL NOT change the Observed or Edited totals.
A status message SHALL say what was selected.

#### Scenario: Drag across the morning in Intervals
- **GIVEN** **Intervals** in Edited on a day starting with Calendar at 08:30
- **WHEN** a person drags across the strip from Calendar to Code Studio
- **THEN** the strip shows one band from 08:30 to 09:55, the rows from Calendar to Code Studio are ticked, the batch bar appears and the Edited total stays the same

#### Scenario: Extend with the keyboard
- **WHEN** a person tabs to the strip, presses Home and then Shift with the Right arrow twice
- **THEN** the three intervals from Calendar to Code Studio are selected and the status says "3 intervals selected, 08:30 to 09:55, 1h 25m active"

#### Scenario: Shift-click from the landed row
- **GIVEN** a person clicked Calendar on the strip and landed on it
- **WHEN** they Shift-click Code Studio on the strip
- **THEN** the intervals from Calendar to Code Studio are selected

#### Scenario: Cross a stretch with nothing recorded
- **GIVEN** nothing recorded from 12:00 to 13:00
- **WHEN** a person selects from the interval before it to the interval after it
- **THEN** the intervals on both sides are selected, the band covers the stretch with nothing recorded, and the batch bar assigns only intervals

#### Scenario: Phone
- **GIVEN** a 390 px wide touch screen
- **WHEN** a person swipes sideways across the strip
- **THEN** the stretch is selected without jumping, the batch bar sits below the strip, and a vertical swipe on the strip still scrolls the page

### Requirement: Keep a busy day's Intervals responsive
On a day with 400 intervals or more, **Intervals** SHALL show its first rows at once and mount the rest in steps that leave room for input, until every shown row is in the page.
The selected row and a row the Day strip jumps to SHALL be in the page before the list lands on them, and returning to a saved scroll position SHALL mount every row first.
On such a day, a row that has laid out SHALL skip layout and paint while off screen, unless it is hovered, focused, expanded, dragged or outlined.

#### Scenario: Open a busy day
- **GIVEN** a day with 5,000 captures and a one-millisecond seam between each pair
- **WHEN** a person switches to **Intervals**
- **THEN** the first rows show before the rest mount, every shown row is in the page once it is done, and ticking a checkbox still responds

#### Scenario: Jump far down a busy day
- **GIVEN** **Intervals** on a day with 5,000 captures and folded seams that is still filling in
- **WHEN** a person clicks the strip near the end of the day
- **THEN** the list lands on the interval under the pointer with the landing outline

#### Scenario: Keep focus rings and pickers whole
- **GIVEN** **Intervals** on a busy day
- **WHEN** a person tabs to a row and expands it to change its project
- **THEN** the focus ring and the project picker draw outside the row without being clipped
