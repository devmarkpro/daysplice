# batch-session-assignment Specification

## Purpose

Allow a person to assign or reset Project and Category across an entire work session, a Week Overview 30-minute slot, or a multi-selected set of Day intervals in one atomic, undoable edit while preserving Observed immutability, exact app/site attribution, and Focus continuity accuracy.

## ADDED Requirements

### Requirement: Evidence-only browser flicker continuity in Focus analysis
Focus continuity analysis SHALL treat contiguous or seam-linked bare-browser captures of up to 1000 ms adjacent to a site in the same browser (`viaApp === label`) as non-task browser fallbacks based on observed evidence alone, regardless of project or category assignment.

#### Scenario: Bulk-assigning a session with 1 ms bare-browser flickers keeps Focus scores stable
- **WHEN** a session contains alternating website captures (`viaApp: "Web Browser"`) and 1 ms bare `"Web Browser"` flickers, and the person assigns a category and project across the entire session
- **THEN** `reviewContinuity` continues to mark the `<= 1000 ms` bare-browser flickers as fallbacks and Focus transition counts do not increase due to the assignment

### Requirement: Pure selection planner, evidence fingerprints, and atomic batch assignment
The system SHALL plan mixed span selections into seam-merged active override ranges, unchanged idle/unknown counts, and optional saved-entry updates with deterministic evidence fingerprints, and SHALL persist the entire batch via an authenticated `POST /api/v1/edits/batch-assign` endpoint in one atomic, undoable revision with stale-revision protection.

#### Scenario: Atomic batch assignment across multiple runs and saved entries with single-step undo
- **WHEN** an authenticated UI session submits `POST /api/v1/edits/batch-assign` spanning multiple seam-separated active runs and an opted-in saved entry on a device (with matching `expectedRevision`), and then invokes Undo
- **THEN** every active capture inside the ranges inherits the assigned project/category in Edited without altering Observed totals, `manualEntryMs`, idle/unknown durations, or app/site attribution, the opted-in saved entry updates in the same revision, stale `expectedRevision` calls return a conflict without partial writes, and a single Undo atomically restores all prior overrides and entries

### Requirement: Bulk Project and Category assignment across Day Sessions, Week Overview, and Day Intervals
The Edited workspace SHALL expose mixed-aware batch Project/Category assignment and Reset-to-automatic controls on Day Sessions (with collapsible sub-second flickers and opt-in entries crossing midnight), Week Overview 30-minute drawers (slot-clipped with opt-in entries extending beyond the slot), and Day Intervals multi-select (checkboxes, Shift-click, and a sticky plan bar), keeping Observed read-only and layouts overflow-free.

#### Scenario: Assigning a multi-capture session, a Week slot, and a multi-interval selection in Demo mode
- **WHEN** a person assigns Project and Category to a multi-capture session in Day Sessions, assigns active captures inside a 30-minute Week Overview drawer, selects multiple intervals (including an idle span) via checkboxes and Shift-click in Day Intervals and applies a batch assignment, switches to Observed, and clicks Undo
- **THEN** each bulk edit commits in one undoable revision with zero `/api/*` requests in Demo mode, idle/unknown spans stay untouched, mixed-session scope (`Keep mixed`, `Set for all`, `Only unassigned`) behaves predictably, consecutive sub-second flickers collapse into an expandable summary without hiding raw evidence, Observed remains immutable, and layouts stay overflow-free across `1440px`, `1024px`, `390px`, and `195px`
