## ADDED Requirements

### Requirement: Inspect a local time in context
The workspace SHALL support non-mutating precise time and range inspection in Day, Week and Reports, using the current reporting zone, basis and filters.

#### Scenario: Locate an exact interval
- **WHEN** a person enters a time, selects a position on the ruler or moves through the agenda by keyboard
- **THEN** the ruler and selected evidence agree, opening the result selects the original interval, and private details stay collapsed

#### Scenario: Check a range and zoom
- **WHEN** a person chooses a start and end or zooms to an hour or fifteen minutes
- **THEN** the summary clips matching active, idle and unknown time to that half-open range without changing the original intervals or inventing coverage

#### Scenario: Inspect the phone week
- **WHEN** a person opens the Week agenda on a phone
- **THEN** the bottom sheet shows all seven dates and the selected day's activity, Escape restores focus without moving the grid, and a chosen interval can be revealed in Week

#### Scenario: Follow a report selection
- **WHEN** a person opens a matching report interval from the agenda
- **THEN** Day shows the selection in the same basis and returning restores the report question and filters

#### Scenario: Handle clock changes
- **WHEN** a person enters a skipped or repeated local time
- **THEN** a skipped time has an explanation and a repeated time requires an explicit occurrence before selection
