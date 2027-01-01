## ADDED Requirements

### Requirement: Review optional attention items
Day and Week SHALL provide a read-only review queue over the current device, range and basis without applying a rule, accepting a proposal or changing any activity.

#### Scenario: Review overlapping reasons
- **WHEN** an interval lacks both a project and a category, or the same tool has repeated explicit assignments
- **THEN** each matching reason links to its supporting intervals, the interface explains overlap and no combined duration is shown

#### Scenario: Review gaps without losing context
- **WHEN** the person checks gaps in the selected Day or Week and closes the queue
- **THEN** confirmed idle, unknown coverage and one-millisecond seams remain distinct and the date, basis, device and filters are unchanged

#### Scenario: Distinguish isolated watcher gaps
- **WHEN** midnight splits a longer unknown gap into one-millisecond pieces or a read is incomplete for that time
- **THEN** those pieces remain unknown coverage and only isolated one-millisecond gaps outside incomplete reads appear as watcher seams

#### Scenario: Follow an item safely
- **WHEN** a person follows an interval, session or pending proposal from the queue
- **THEN** the existing timeline, session controls or approvals preview opens without a mutation and private details stay collapsed
