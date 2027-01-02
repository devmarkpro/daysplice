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
Runs SHALL process completed work only and preserve manual assignments and labels, notes, entries, hidden spans, existing catalog items and captured activity.
They SHALL only append rules supported by repeated evidence and a qualifying dry run.
New projects and categories SHALL each require their own creation permission and the separately minimized naming packet.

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

### Requirement: Choose the level of automatic organization
Autopilot SHALL offer on-demand previews without writes, standard assignment and explicitly approved hands-off catalog creation, leaving existing approvals unchanged.

#### Scenario: Choose actions
- **WHEN** a person chooses a preset
- **THEN** Show all enabled actions before consent and preview the first write. Suggest only must not commit changes.

#### Scenario: Organize recurring work
- **WHEN** eligible activity repeats across local dates
- **THEN** Create at most one project and one category per run, use active items first, flag archived names and rule conflicts and keep overrides reversible.

#### Scenario: Keep concentration checks
- **WHEN** a single project dominates the week
- **THEN** Recognize only the reviewed group and target while pausing unrelated concentrated assignments.

#### Scenario: Respect limits
- **WHEN** the naming step would exceed a budget or work changes during generation
- **THEN** Reject stale or over-budget work before saving and skip replayed actions.

### Requirement: Choose how to hear about completed runs
Daysplice SHALL keep local results available and offer off, exceptions, daily digest, every nonempty run and selected events with independent opt-in desktop alerts.

#### Scenario: Select meaningful outcomes
- **WHEN** a person chooses exceptions or selected actions
- **THEN** Skip empty runs and route notices to their saved results without displaying private details on the desktop.

#### Scenario: Respect the reporting clock
- **WHEN** quiet hours span midnight or the clock repeats
- **THEN** Defer delivery and deduplicate a daily digest and individual outcomes across retries and tabs.

#### Scenario: Decline notifications
- **WHEN** a browser cannot deliver alerts or a person declines permission
- **THEN** Keep the in-app history available and never ask for permission on page load or in Demo.

### Requirement: Enroll a browser for closed-tab alerts
Daysplice SHALL require separate per-browser consent, keep all activity details local and deliver a generic notice only to an enrolled browser through an approved push service.

#### Scenario: Choose Web Push
- **WHEN** a person enables closed-tab alerts after reading the timing disclosure
- **THEN** Request browser permission on that action only and do not enroll Demo, MCP or trigger-token callers.

#### Scenario: Deliver a local result
- **WHEN** the service completes an eligible run with no tab open
- **THEN** Send only an encrypted opaque reference, open the local run for inspection and never approve changes from the notification.

#### Scenario: Recover and unsubscribe
- **WHEN** the push service is unavailable or a subscription is revoked
- **THEN** Retry transient failures with a bounded delay, deduplicate deliveries and stop on explicit removal or expired subscriptions.
