# autopilot Specification

## Purpose

Organize completed sessions within explicit standing approval, with reversible changes and a local run history.

## Requirements

### Requirement: Consent and controls
Autopilot SHALL start off and require confirmation of the exact device, provider, actions, disclosure revision, schedule and limits. Pause and disable SHALL stop future work without reverting prior changes.

#### Scenario: First run and a changed policy
- **WHEN** a person confirms the agreement and requests the first run
- **THEN** they see a preview before the first write and a later policy or provider change blocks further unattended work until confirmation

### Requirement: Additive organization
Runs SHALL process completed work only. They SHALL preserve manual assignments and labels, notes, entries, hidden spans, catalog and captured activity. They SHALL only append rules supported by repeated evidence and a qualifying dry run.

#### Scenario: Anomalous output
- **WHEN** an answer exceeds the rejected-action or assignment concentration limit
- **THEN** the run is quarantined before writing and unattended work pauses

### Requirement: Composite revision and selective rollback
One successful organization run SHALL create one undoable revision. Storage SHALL maintain verified backups, per-item provenance and private artifacts separately from metadata.

#### Scenario: Undoing a run after manual edits
- **WHEN** someone edits a generated label and then reverses the run
- **THEN** Daysplice preserves the edited item, reverts untouched items, records declined targets and lets Undo restore a rollback

### Requirement: Scheduled and command-line runs
On-open, nightly and periodic triggers SHALL obey the local calendar, daily budgets and retry limits. Remote trigger tokens SHALL allow only run, status, pause and resume on loopback.

#### Scenario: Repeated triggers and shutdown
- **WHEN** evidence is unchanged or the service is paused or stopped
- **THEN** the provider receives no duplicate requests, and the CLI reports an offline service distinctly

### Requirement: Local run review
Settings SHALL offer a keyboard-accessible consent sheet and run results including applied and retained changes. Demo SHALL simulate the workflow without network traffic.

#### Scenario: Reviewing an example run
- **WHEN** a person enables Autopilot, runs it, reverts an item and turns it off in Demo
- **THEN** the example preserves remaining edits and makes no API calls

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
