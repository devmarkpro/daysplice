## ADDED Requirements

### Requirement: Choose how to hear about completed runs
Daysplice SHALL keep local results available and offer off, exceptions, daily digest, every nonempty run and selected events with independent opt-in desktop alerts.

#### Scenario: Select meaningful outcomes
- **WHEN** a person chooses exceptions or selected actions
- **THEN** Skip empty runs and route notices to their saved results without displaying private details on the desktop.

#### Scenario: Respect the reporting clock
- **WHEN** quiet hours span midnight or the clock repeats
- **THEN** Defer delivery and deduplicate a daily digest and individual outcomes across retries and tabs.

#### Scenario: Decline notifications
- **WHEN** a browser cannot deliver alerts or a person declines permission
- **THEN** Keep the in-app history available and never ask for permission on page load or in Demo.
