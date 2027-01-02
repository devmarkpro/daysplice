## ADDED Requirements

### Requirement: Inspect captures in Day and Week
The dashboard SHALL request watcher details only on explicit inspection, group events by source, show event role and timing, and render arbitrary fields as inert, wrapping text with keyboard and phone access.

#### Scenario: Inspect a captured interval in either view
- **WHEN** a person opens watcher details in Day or Week and expands an event
- **THEN** the dialog shows its watcher, bucket, type, identifier, time and structured fields without changing the totals or following captured links

#### Scenario: Retry or leave an inspection
- **WHEN** an inspection fails, returns no events, is incomplete or is dismissed while loading
- **THEN** the dialog distinguishes those states, permits retry on failure and does not reveal stale data after dismissal or selection changes

#### Scenario: Offline demonstration
- **WHEN** a person uses a phone or keyboard to inspect a demo interval
- **THEN** synthetic events display with no service request, horizontal overflow or loss of focus on dismissal
