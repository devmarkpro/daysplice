## ADDED Requirements

### Requirement: Edit an interval where it appears
The Edited workspace SHALL offer the same entry editor from Week and supporting report intervals, preserving context without switching to Day.

#### Scenario: Correct a captured interval
- **WHEN** a person edits an active interval from a report or the Week inspector
- **THEN** saving updates Edited in place, retains the view and filters, and leaves Observed unchanged

#### Scenario: Edit a saved interval across midnight
- **WHEN** a person opens a saved interval from a daily report slice
- **THEN** the editor uses the complete saved entry with its private note hidden and preserves unchanged fields on save

#### Scenario: Stale or unavailable detail
- **WHEN** the day is unavailable or no longer matches the report
- **THEN** editing cannot target a different interval and the person can retry or return without losing the report
