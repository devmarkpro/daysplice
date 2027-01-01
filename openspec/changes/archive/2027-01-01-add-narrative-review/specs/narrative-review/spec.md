# narrative-review Specification

## Purpose

Give people a cited, exportable review of a selected period without sending raw evidence.

## ADDED Requirements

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

### Requirement: Navigation and export
Reports and horizon views SHALL expose the same review with keyboard-accessible citation links and Markdown export.

#### Scenario: Reviewing a range in Demo
- **WHEN** a person previews and generates a review, copies it, downloads it and follows a citation
- **THEN** both Markdown outputs match the rendered content, drill-down preserves context, and the browser makes zero API requests
