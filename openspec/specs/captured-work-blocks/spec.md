# captured-work-blocks Specification

## Purpose

Allow a person to label, annotate, pin, resize, split, merge across idle breaks, hide, delete, or convert captured work sessions as first-class Captured Work Blocks while preserving exact Observed evidence timing, 100% app and website attribution, privacy redaction, and single-step Undo.

## Requirements

### Requirement: Evidence-backed Captured Work Blocks model and precedence
The system SHALL store device-scoped non-overlapping `CapturedWorkBlock` records separately from claimed `entries` and reconstruct Edited timelines with precedence `Claimed entry > Explicit hidden span > Hidden Work Block (active slices only) > Interval override > Visible Work Block field > Rule`, counting active time strictly from underlying Observed active evidence and preserving app and website attribution.

#### Scenario: Work Block preserves attribution, keeps idle exact across merge/hide, and respects interval exceptions
- **WHEN** a person creates or merges a Captured Work Block spanning active captures and an idle break, sets a label, private note, Project, and Category, adds an interval exception inside it, and toggles hidden on/off
- **THEN** Edited active totals count only underlying Observed active captures (never idle or 1ms seams), app and website attribution stays intact across Reports and CSV, the interval exception overrides the block field for its slice, hiding converts only active slices to `hidden`, and Observed remains unchanged

### Requirement: SQLite migration 005_work_blocks, atomic lifecycle API, privacy redaction, and MCP parity
The system SHALL migrate SQLite cleanly via `005_work_blocks` with pre-migration backup, expose authenticated single-revision endpoints for Work Block create, update, delete, split, merge, convert-to-claimed-entry, batch-assign pinning, and safe legacy correction repair with single-step Undo, redact private block notes in server logs and MCP (gated by `notes` scope), keep MCP `savedEntries` claimed-only with explicit `blocks[]`, and exclude block labels and notes from Rollups.

#### Scenario: Lifecycle mutations, legacy repair, MCP redaction, and atomic Undo persist across SQLite restart
- **WHEN** an authenticated UI session creates, updates (clearing interval exceptions), splits, merges across an idle gap, converts a Work Block to a claimed entry, or repairs a legacy label-only correction on SQLite, restarts the repository, inspects MCP with and without `notes` scope, and invokes Undo
- **THEN** all changes persist across restart, MCP keeps `savedEntries` claimed-only and redacts `blocks[].note` unless `notes` scope is granted, Rollups omit block labels/notes, and each action reverses atomically in one Undo

#### Scenario: Stale-revision and overlapping-block rejections leave persisted state unchanged and preserve editor drafts
- **WHEN** a Work Block mutation is submitted against a stale `expectedRevision` or overlaps an existing Work Block on the same device, or a background timeline refresh fails while the editor is open
- **THEN** the server rejects the write (`409 revision-conflict` or `409 entry-conflict`) without modifying persisted Work Blocks, interval overrides, or the edit revision, and the Work Block editor stays mounted with the unsaved draft retained, blocks conflicting writes, and offers explicit reload/retry recovery

### Requirement: Unified Work Block editing across Day Sessions, Week Overview, and Day Intervals
The Edited workspace SHALL render saved Work Blocks as pinned Day Session chapters (with midnight continuations and drift cues), pin suggested sessions on inline assignment, provide a unified Work Block editor (label, collapsed note, exception previews, resize, split, merge across idle, hide, delete, and conversion preview), expose touching blocks in Week drawers, and offer contiguous grouping in Day Intervals multi-select while keeping Observed read-only.

#### Scenario: Labeling, splitting, merging across idle, converting, and grouping Work Blocks in Demo and live modes
- **WHEN** a person edits and pins a session in Day Sessions, groups contiguous intervals in Day Intervals (and checks scattered selection guidance), inspects a touching Work Block in a Week Overview drawer, switches to Observed, and clicks Undo
- **THEN** the pinned session keeps its custom label without erasing app/site attribution, private notes stay collapsed until revealed, conversion previews exact active-time delta and attribution loss, Demo mode makes zero `/api/*` requests, Observed stays read-only and immutable, and layouts stay overflow-free across desktop and phone widths
