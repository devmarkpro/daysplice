## ADDED Requirements

### Requirement: Preserve hidden time during inspection
Edited reports SHALL support inspection of hidden coverage without including private content or counting hidden time as active.

#### Scenario: Inspect a hidden fragment
- **WHEN** a manual entry splits a hidden interval and the person inspects the later fragment
- **THEN** Day selects only that fragment and Reports shows its bounds as hidden with the correct total

#### Scenario: Read hidden coverage safely
- **WHEN** a dashboard client requests hidden coverage
- **THEN** each returned slice contains only its date, start, end and duration and the slices reconcile with the daily hidden totals
- **AND** a client that does not request it receives the existing response shape
