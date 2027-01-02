## ADDED Requirements

### Requirement: Find and organize time using watcher fields
People SHALL be able to search an inspected day by watcher, field and value, review grouped coverage and supporting captures, and apply a one-time assignment rule to explicitly previewed, complete Edited matches.

#### Scenario: Concurrent events and instants
- **WHEN** matching watcher events overlap, touch an interval boundary or have zero duration
- **THEN** the report counts only the union of matching active time and keeps instants searchable without adding time

#### Scenario: Preview and apply a watcher condition
- **WHEN** a person finds matches and chooses a project or category in Edited
- **THEN** the UI previews eligible ranges before committing a reversible batch and prevents changes from Observed or incomplete evidence
