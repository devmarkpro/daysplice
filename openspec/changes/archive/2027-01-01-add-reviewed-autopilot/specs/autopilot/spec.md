# autopilot Specification

## Purpose

Organize completed sessions within explicit standing approval, with reversible changes and a local run history.

## ADDED Requirements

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
