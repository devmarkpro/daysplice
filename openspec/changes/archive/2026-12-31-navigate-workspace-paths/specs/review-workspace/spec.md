## ADDED Requirements

### Requirement: Navigate workspace visits by path
Daysplice SHALL give Day, Week and Reports stable paths and restore prior workspace visits on browser Back and Forward.

#### Scenario: Restore a visit
- **WHEN** a person switches from Day to Week to Reports and navigates Back or Forward
- **THEN** each visit restores the view, date, source, device, basis and filters without extra history entries or clearing demo edits

#### Scenario: Open a legacy link
- **WHEN** a person visits a query-based view link or reloads its canonical path
- **THEN** the same view and range open, the demo prefix stays isolated and filter changes replace the current visit

#### Scenario: Protect an open editor
- **WHEN** a person presses Back within the workspace while editing an unsaved entry
- **THEN** the draft remains available and the URL still matches the displayed workspace
