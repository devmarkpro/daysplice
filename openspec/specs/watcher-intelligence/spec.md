# watcher-intelligence Specification

## Purpose

Use context from unfamiliar watchers without adding background time to a person's day.

## Requirements

### Requirement: Discover and correlate watcher fields
The system SHALL discover eligible nested fields across events from distinct same-device sources, associate them only with visible active captures and distinguish overlap from contribution without changing time accounting.

#### Scenario: A new observer records instants and nested data
- **WHEN** an unfamiliar watcher records fields on different events and a zero-duration observation at a boundary
- **THEN** discovery includes both shapes and only the capture containing the instant in its half-open range receives its context

#### Scenario: Exclusions and dense activity
- **WHEN** private, excluded, hidden or idle time overlaps events or a source is incomplete
- **THEN** protected activity stays out of the packet, context remains bounded and deduplicated, and unavailable or reduced context does not remove the original sessions

### Requirement: Find and organize time using watcher fields
People SHALL be able to search an inspected day by watcher, field and value, review grouped coverage and supporting captures, and apply a one-time assignment rule to explicitly previewed, complete Edited matches.

#### Scenario: Concurrent events and instants
- **WHEN** matching watcher events overlap, touch an interval boundary or have zero duration
- **THEN** the report counts only the union of matching active time and keeps instants searchable without adding time

#### Scenario: Preview and apply a watcher condition
- **WHEN** a person finds matches and chooses a project or category in Edited
- **THEN** the UI previews eligible ranges before committing a reversible batch and prevents changes from Observed or incomplete evidence
