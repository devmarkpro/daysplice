## ADDED Requirements

### Requirement: Inspect the working workspace with synthetic cases
The development gallery SHALL offer deterministic workload and failure examples without querying a service, loading personal data or changing the fixed showcase.

#### Scenario: Explore different workloads
- **WHEN** a contributor chooses a quiet, fragmented, dense, long session, unassigned, irregular week, long-label, large catalog, empty or incomplete example
- **THEN** the workspace presents only invented activity and the example can be reset without saving edits to a service

#### Scenario: Keep an example isolated
- **WHEN** a contributor opens a gallery example, changes view, edits an interval and returns to the gallery
- **THEN** no API or external requests occur and the example never changes into a live workspace

#### Scenario: Recover from a failed connection
- **WHEN** a contributor chooses Offline and retries the failed connection
- **THEN** the sample timeline loads locally and reloading the page restores the failure

#### Scenario: Open a development link in a built client
- **WHEN** someone follows a gallery link outside development
- **THEN** the fixed synthetic showcase opens instead of the live workspace

#### Scenario: Compare working layouts
- **WHEN** a contributor runs the working UI checks
- **THEN** the checks exercise light and dark modes, a saved accent, keyboard focus, reduced motion, text scaling and narrow screen bounds separately from the fixed showcase
