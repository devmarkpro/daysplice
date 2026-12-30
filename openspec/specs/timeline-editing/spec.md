# timeline-editing Specification

## Purpose

Allow a person to record manual entries, hide or move captured intervals, resolve conflicts, and undo changes in an Edited timeline while keeping Observed ActivityWatch evidence immutable and protected by authenticated UI sessions.

## Requirements

### Requirement: Separate Observed and Edited timelines
The system SHALL compute Observed and Edited timelines from one pure domain calculation. Manual entries, hidden spans, and corrections SHALL affect only Edited totals on the selected device and SHALL never alter Observed totals or ActivityWatch data. Saved entries SHALL win over hidden spans, which SHALL win over observed activity. Saved entries SHALL never overlap on the same device.

#### Scenario: Roadmap meeting example
- **WHEN** an editor is active from 09:00 to 10:00 on Monday and the person adds a manual meeting entry from 09:15 to 09:30 on Monday
- **THEN** Observed remains 60 minutes of editor while Edited shows 45 minutes of editor and 15 minutes of meeting, and moving the meeting to Tuesday restores Monday Edited to the full 60 minutes of editor while Observed stays unchanged throughout

#### Scenario: Device isolation
- **WHEN** the person creates a manual entry or hides a captured interval on workstation-alpha
- **THEN** laptop-bravo retains its exact Observed and Edited timelines with zero cross-device leakage

### Requirement: Anchor corrections to fixed original intervals
Moving or resizing a captured block SHALL atomically store a replacement entry and a linked hidden span anchored to fixed original instants with minimal source references. Restoring a moved block SHALL atomically remove both the replacement entry and its linked hidden span.

#### Scenario: Growing or missing captured source
- **WHEN** a captured block from 09:00 to 09:30 is moved to 10:00 to 10:30 and the underlying watcher event later grows to 09:45 or disappears
- **THEN** the correction stays fixed at 10:00 to 10:30, the hidden span stays fixed at 09:00 to 09:30, any new observed time from 09:30 to 09:45 appears without moving the correction, and missing sources remain inspectable and restorable

#### Scenario: Atomic restore of a moved block
- **WHEN** the person restores a hidden span linked to a moved captured block
- **THEN** both the hidden span and its linked replacement entry are removed in one atomic revision and the original observed interval reappears in Edited

### Requirement: Resolve competing saved edits explicitly
The system SHALL reject overlapping saved entries on the same device by default with a structured conflict payload identifying the colliding entries, and SHALL apply explicit conflict resolution strategies atomically when requested.

#### Scenario: Conflict preview and explicit resolution
- **WHEN** a mutation attempts to save an entry overlapping an existing saved entry on the same device without a resolution strategy
- **THEN** the request fails with a conflict error listing the colliding entry without changing persisted data, and retrying with an explicit trim or replace resolution applies atomically in one revision

### Requirement: Persist revisions, undo, and safe SQLite migrations
All manual entries, hidden spans, and revision history SHALL persist across service restarts through a repository interface backed by owner-only SQLite files with pre-migration backups and atomic undo.

#### Scenario: Persistence across restart and undo
- **WHEN** the person creates, updates, hides, and deletes entries, restarts the Daysplice service, and invokes undo
- **THEN** persisted edits survive the restart and undo atomically reverses the latest revision while keeping previous history intact

#### Scenario: Owner-only files and pre-migration backup recovery
- **WHEN** the SQLite storage adapter initializes or applies a pending migration on an existing database
- **THEN** database and backup files use owner-only permissions on POSIX, a verified backup is written before migration, and a failing migration leaves the prior database state recoverable

### Requirement: Require authenticated UI sessions for mutations
Every mutation endpoint SHALL require an authenticated UI session bound to a loopback origin and SHALL reject anonymous callers and MCP tokens even when a valid Origin header is present. Private entry notes and session credentials SHALL stay redacted from server logs.

#### Scenario: Anonymous and MCP token rejection on mutations
- **WHEN** an anonymous request or a request carrying an Authorization bearer token calls a mutation endpoint with a valid same-origin loopback Origin header
- **THEN** the server rejects the request without modifying persisted data or leaking credentials or private notes into logs

### Requirement: Edit entries in the day view
The day view SHALL allow creating, editing, splitting, merging, deleting, hiding, restoring, and undoing entries using keyboard and exact time controls, plus direct move and resize gestures with live previews and Escape cancellation.

#### Scenario: Keyboard day editing and failed-save recovery
- **WHEN** a person creates, edits, or deletes an entry in the day view using keyboard controls with exact dates, times, and private notes and a save fails (including a transient error or stale revision conflict)
- **THEN** private notes stay hidden until expanded, unmodified exact instants (including sub-minute seconds and fall-back DST occurrences) are preserved, the UI preserves the pending edit on failure, refreshes stale revisions without closing the form, explains the failure or conflict, restores keyboard focus cleanly on close, and recovers on retry or undo

#### Scenario: Atomic split and merge with pre-save compatibility checks
- **WHEN** a person splits a plain manual entry at an exact timestamp strictly inside its interval (including sub-minute entries) or merges two plain manual entries on the same device
- **THEN** split and merge each commit atomically in one undoable revision; linked captured-span corrections cannot be split or merged so atomic restore integrity holds; merging absorbs an empty gap when no saved entry lies between the two entries while rejecting mismatched labels, conflicting non-empty notes, or intervening saved entries with clear inline explanations before saving

#### Scenario: Direct timeline move and resize
- **WHEN** a person drags a block body to move or drags either edge to resize on the daily timeline (including very short sub-minute blocks, while scrolling, across local midnight, or onto an overlapping entry) or uses equivalent keyboard controls
- **THEN** the timeline previews the destination slot, snapped times, exact duration, midnight-crossing date, and any colliding saved entries without layout shift before release, cancels cleanly on Escape or pointer cancellation, hands overlapping drops into explicit conflict resolution without overwriting silently, and supports atomic undo after release
