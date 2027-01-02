## ADDED Requirements

### Requirement: Select a stretch on the Day strip
In Edited, dragging across the Day strip, Shift-clicking a second point or pressing Shift with the arrow, Page Up, Page Down, Home or End keys on it SHALL select every interval whose midpoint lies in the stretch between the two targets, replacing the current selection.
Watcher seams SHALL NOT be selected, and selecting SHALL NOT change the Observed or Edited totals.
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

### Requirement: Cancel and clear a strip selection
Escape during a drag SHALL cancel it.
On the focused strip, Escape SHALL hide the readout first and clear the selection when the readout is hidden.
A plain click or tap SHALL still jump and keep the selection.
Observed SHALL NOT select: a drag SHALL do nothing and Shift-click SHALL jump.

#### Scenario: Escape twice
- **GIVEN** three intervals selected with the keyboard and the readout showing
- **WHEN** a person presses Escape twice on the strip
- **THEN** the first Escape hides the readout and the second clears the selection and says so

#### Scenario: Observed
- **GIVEN** Observed
- **WHEN** a person drags across the strip
- **THEN** nothing is selected and the list does not move

### Requirement: Keep the Day strip and the Intervals rows in sync
The strip SHALL show the selected Intervals rows as bands, and the Intervals checkboxes SHALL tick the intervals the strip selects.
Switching between **Sessions** and **Intervals** SHALL keep the selection, and changing the day, device, basis or mode SHALL clear it.

#### Scenario: Untick a row inside the band
- **GIVEN** a stretch from Calendar to Code Studio selected on the strip
- **WHEN** a person unticks Team Chat in **Intervals**
- **THEN** the strip shows two bands, one for Calendar and one for Code Studio

### Requirement: Act on a Day strip selection
The Intervals batch bar SHALL assign the selection, and Undo SHALL revert the whole batch.
In **Sessions**, a notice SHALL show the selection with **Assign in Intervals**, which switches to **Intervals** with it, and **Clear**.
A selection of one band with no activity and no entries SHALL offer **Add entry** for the band's times.

#### Scenario: Assign a stretch and undo it
- **GIVEN** a stretch from Calendar to Code Studio selected on the strip
- **WHEN** a person assigns it to Orbit in the batch bar and then chooses Undo
- **THEN** the three intervals show Orbit, and one Undo returns all three to their previous assignment

#### Scenario: Select in Sessions
- **GIVEN** **Sessions** in Edited
- **WHEN** a person drags across the morning on the strip and chooses **Assign in Intervals**
- **THEN** **Intervals** shows with the same intervals ticked and the batch bar ready

#### Scenario: Add an entry over unknown time
- **GIVEN** unknown time from 10:35 to 10:45
- **WHEN** a person selects only that interval on the strip
- **THEN** the batch bar offers **Add entry** for 10:35 to 10:45, and choosing it opens the entry editor with those times
