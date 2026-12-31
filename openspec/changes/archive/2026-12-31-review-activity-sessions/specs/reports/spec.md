## ADDED Requirements

### Requirement: Explain incomplete context in busy reports
Reports SHALL distinguish an attribution boundary from a tool switch and avoid presenting wholly unclassified time as rated category focus.

#### Scenario: Unclassified activity and browser fallback
- **WHEN** all activity lacks categories and a site alternates with its browser fallback
- **THEN** the ribbons initially show tools, category focus has no score and the fallback itself does not count as a switch or distraction

#### Scenario: Inspect a long interval list
- **WHEN** a report contains hundreds of supporting intervals
- **THEN** a bounded list exposes the exact rows and their actions through keyboard-accessible navigation
- **AND** each selection keeps its own page across edits and a return from Day

#### Scenario: Distinguish a watcher seam from missing coverage
- **WHEN** two scored captures are separated by a one-millisecond Unknown span outside incomplete coverage
- **THEN** focus and ribbon switches treat the captures as adjacent but the gap remains Unknown and contributes no active or scored time
- **AND** a longer Unknown span or an incomplete read breaks continuity
