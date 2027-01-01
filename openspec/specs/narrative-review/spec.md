# narrative-review Specification

## Purpose

Give people a cited, exportable review of a selected period without sending raw evidence.

## Requirements

### Requirement: Bounded aggregate evidence
Reviews SHALL use canonical totals, signed prior-period deltas and explicit coverage. They SHALL contain only aggregates and fit the approved byte budget for up to 366 days.

#### Scenario: Reviewing a leap year with unavailable evidence
- **WHEN** some dates lack confirmed coverage
- **THEN** unknown time stays explicit, missing focus has no score, and the packet excludes notes, window titles, URLs, device names and labels

### Requirement: Grounding and lifecycle
The service SHALL verify the preview before generation and accept at most three suggestions, each citing an included metric and handle. Only validated reviews SHALL persist privately, outside timeline Undo and exports of activity.

#### Scenario: Rejecting unsupported claims and marking stale reviews
- **WHEN** an output has unsupported digits, markup, citations or too many suggestions, or the evidence or policy changes
- **THEN** invalid output never replaces the prior review and a stale review requires manual regeneration

#### Scenario: Generating while the current period is still being recorded
- **WHEN** a watcher extends a live capture while a person inspects a Narrative preview
- **THEN** the service rebuilds through the preview's watcher cutoffs, verifies the exact approved packet before sending and includes later activity in the next preview

#### Scenario: Correcting activity inside the preview
- **WHEN** evidence changes the reviewed totals before a cutoff, or the receipt expires or has already been used
- **THEN** verification and generation reject the receipt without sending activity to the provider

#### Scenario: Live activity across reporting midnight
- **WHEN** the latest heartbeat ended just before midnight and extends into the next reporting day during approval
- **THEN** verification and generation preserve the inspected totals across both days, and a fresh preview includes the new activity

### Requirement: Navigation and export
Reports and horizon views SHALL expose the same review with keyboard-accessible citation links and Markdown export.

#### Scenario: Reviewing a range in Demo
- **WHEN** a person previews and generates a review, copies it, downloads it and follows a citation
- **THEN** both Markdown outputs match the rendered content, drill-down preserves context, and the browser makes zero API requests
