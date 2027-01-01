## ADDED Requirements

### Requirement: Fold gaps between Day sessions
Day sessions SHALL show Idle and Unknown time between sessions as a slim separator with its kind and duration instead of a session row, with one separator for adjacent gaps.
A break of an hour or more SHALL show its start and end times on a taller separator.
A gap in which neither Idle nor Unknown time reaches a second SHALL NOT get a separator.
Totals, the Day strip, **Intervals**, **Find time** and the review queue SHALL NOT change.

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

### Requirement: Reach and open a gap separator
Each gap separator SHALL be a button that keyboard and screen reader users can reach, with an accessible name that holds its kind, duration and clock times.
Opening it SHALL list its intervals with **Inspect**, and a Day strip jump into the gap SHALL land on it.
Its target SHALL be at least 24 px tall with a pointer and 44 px on touch.

#### Scenario: Keyboard and screen reader
- **WHEN** a person tabs to the separator for Idle time from 04:21 to 04:35 and presses Enter
- **THEN** its name is "Idle 14m, 04:21 to 04:35", it reports that it is expanded, and the Idle interval appears with **Inspect**

#### Scenario: Jump into a break
- **WHEN** a person uses the Day strip to jump to a time inside a break
- **THEN** the break's separator shows the landing marker and takes focus
