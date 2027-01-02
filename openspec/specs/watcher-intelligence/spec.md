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
