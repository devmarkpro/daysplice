## ADDED Requirements

### Requirement: Learn from manual corrections
Daysplice SHALL suggest local matches from repeated direct corrections, let people edit or disable them and apply enabled matches only to future completed unassigned work under standing approval.

#### Scenario: Require independent evidence
- **WHEN** a person edits one field on two dates with the same app or site
- **THEN** Show the pattern and reason without counting automatic guesses, conflicting choices or repeated captures from the same day.

#### Scenario: Review future matches
- **WHEN** a person enables a learned match and reviews its start date
- **THEN** Respect explicit clears, exclusions, scope and existing assignments and never send the learning history to a provider.

#### Scenario: Fix similar activity separately
- **WHEN** a person previews similar work this week
- **THEN** Require a fresh confirmation before applying one reversible batch and reject replay.

#### Scenario: Manage learning in Demo
- **WHEN** a person uses Organize in Demo
- **THEN** Support a read-only search for corrections and independent permission controls without network access.
