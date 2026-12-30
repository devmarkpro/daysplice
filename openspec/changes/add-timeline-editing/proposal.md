# Proposal

## Why

Read-only day review explains what ActivityWatch captured, but a real workday includes offline meetings, phone calls, forgotten timers, and captured spans that belong at a different time or should be removed from a timesheet. People need to record manual work and make reversible corrections without mutating raw ActivityWatch evidence.

## What Changes

- Introduce an **Edited** timeline calculation alongside immutable **Observed** totals using one shared pure domain engine: saved entries win over hidden spans, which win over observed activity; saved entries never overlap on the same device.
- Persist manual entries, fixed-instant hidden spans, linked capture corrections, monotonic revisions, and reversible undo history in a local owner-only SQLite database behind a repository interface with pre-migration backups and an in-memory twin for tests.
- Protect every mutation endpoint from the first write route with an authenticated UI session (HttpOnly cookie plus CSRF header) that rejects anonymous callers and MCP tokens even with a valid same-origin `Origin` header.
- Build day-view entry CRUD (create, edit, split, merge, delete, hide, restore, undo) and direct timeline move/resize gestures with keyboard and exact-field equivalents in subsequent tasks.

## Capabilities

### New Capabilities

- `timeline-editing` — persist device-scoped manual entries, fixed-instant hidden spans, linked capture corrections, conflict resolution, revisions, undo, and day-view editing controls over an immutable Observed baseline.

### Modified Capabilities

None. The shipped `day-review` read-only specification remains intact; Observed calculations never change when Edited data changes.

## Impact

Adds pure Edited-timeline calculation in `src/domain/`, versioned v1 editing contracts and fixtures in `src/contracts/` and `fixtures/contracts/`, a repository-isolated `node:sqlite` storage adapter under `src/server/storage/`, UI session authentication under `src/server/auth/`, and authenticated `/api/v1/edits/*` and `/api/v1/session` endpoints. ActivityWatch buckets remain strictly read-only.
