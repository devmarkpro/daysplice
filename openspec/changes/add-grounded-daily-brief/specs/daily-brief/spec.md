# daily-brief Specification

## Purpose

Turn the selected day into a standup draft with verifiable measurements and links to the work behind each highlight.

## ADDED Requirements

### Requirement: Grounded highlights and standup
Each highlight and focus callout SHALL cite a disclosed handle, and each measurement SHALL come from a Daysplice fact token.
Blockers SHALL use only explicitly disclosed blocker notes.

#### Scenario: Accepting a structured response
- **WHEN** all citations and fact tokens match the packet
- **THEN** the rendered brief and copy text use the same formatted facts, and the totals match Reports on regular days, overnight captures and both DST transitions

#### Scenario: Rejecting invented claims
- **WHEN** the response contains an unknown handle, unsupported digits, unsafe markup or a fabricated blocker
- **THEN** the service attempts at most one repair, rejects a second invalid answer and saves no partial output

### Requirement: Request and storage lifecycle
Generation SHALL require a UI session, enabled provider and current disclosure approval, and SHALL support cancellation.
Only validated artifacts SHALL persist in private storage after a verified migration backup.
Regeneration SHALL replace the previous brief for that device and day only on success. Saving a brief SHALL NOT create a timeline revision. Timeline Undo and clearing run history SHALL preserve the saved brief. Its text SHALL remain outside logs, MCP, CSV and rollups.

#### Scenario: Cancelling or changing a day
- **WHEN** a run is cancelled or its preview has changed
- **THEN** the service preserves any prior artifact and records no prompt or model output in the run history

#### Scenario: Reopening a saved result
- **WHEN** the person opens the same day after restart and then changes an entry, assignment, Work Block, rule or disclosure policy
- **THEN** the result survives restart and shows Out of date after the change, with manual regeneration and no automatic provider calls

### Requirement: Accessible Day Assistant
Edited Day SHALL offer an independently scrollable Assistant with citations, language, length and style controls, an editable standup draft and Markdown and plain text copy.

#### Scenario: Reviewing a brief in Demo
- **WHEN** a person generates a brief, copies a standup and follows a citation in Demo on desktop or phone
- **THEN** the real renderer verifies the synthetic result, the cited session receives focus with private details collapsed, and the browser makes no API calls
