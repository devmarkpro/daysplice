## ADDED Requirements

### Requirement: Review busy timelines at two scales
The workspace SHALL offer grouped and exact views of the same resolved basis without changing or rounding the underlying evidence.

#### Scenario: Review a fragmented day
- **WHEN** a person opens a busy day with active captures separated by one-millisecond watcher gaps
- **THEN** the default feed groups work, accounts separately for unknown time and lets the person reach the original interval without exposing private evidence by default

#### Scenario: Inspect a busy week by clock time
- **WHEN** the week has many short captures
- **THEN** the overview is bounded by clock slots rather than event count and the user can inspect and edit individual members without leaving Week

#### Scenario: Assign without replacing activity
- **WHEN** a person changes only the project or category on a captured interval in the editor
- **THEN** the assignment applies to Edited without replacing tool attribution, and Observed remains unchanged
