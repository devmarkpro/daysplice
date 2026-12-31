# mcp-edit-proposals Specification

## Purpose

Allow local MCP agents with explicit user-granted write-proposal scopes to preview and queue edits to Daysplice entries, projects, and categories while keeping raw ActivityWatch immutable, requiring human approval from a distinct authenticated Daysplice UI session bound to a specific preview, revision, and expiry, recording full actor audit history, and supporting atomic undo and immediate UI refresh.

## ADDED Requirements

### Requirement: Explicit write-proposal access and immutable ActivityWatch preview
The system SHALL keep default MCP access read-only, require explicit user-granted write-proposal scopes (`write:entries` for entry/correction/hide/restore/override operations, `write:organization` for project/category operations) and explicit MCP client opt-in (`DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true`) before proposing edits, compute an exact dry-run preview without mutating saved data or ActivityWatch, and keep raw ActivityWatch strictly immutable.

#### Scenario: Rejecting unauthorized write proposals and previewing valid entry, project, and category proposals
- **WHEN** an MCP client with a read-only token (or without `write:entries` / `write:organization`) calls a proposal endpoint or tool, versus when an authorized MCP client proposes edits to entries, projects, or categories (including conflict-detected overlaps)
- **THEN** unauthorized tokens fail with `403 forbidden` (and default read-only MCP processes reject write tools with `read-only-mode`), authorized proposals return a structured before/after preview with `proposalId`, `previewHash`, `baseRevision`, `expiresAt`, and `status: "pending"` without mutating entries/projects/categories or ActivityWatch, unresolvable overlapping entry conflicts fail cleanly with `409 entry-conflict`, and resolvable conflicts (`trim-existing` / `replace-existing`) surface all affected entries in the preview

### Requirement: Preview, revision, one-time-use, expiry, and duplicate binding
The system SHALL cryptographically bind each confirmation to one specific `proposalId`, `previewHash`, `baseRevision`, and `expiresAt`, reject stale revisions, mismatched previews, duplicate proposals/idempotency keys, expired proposals, and replayed confirmations, and allow both the human (via UI reject) and the proposing agent (via scoped cancel) to cancel pending proposals before approval.

#### Scenario: Rejecting stale, mismatched, duplicate, expired, and replayed approvals
- **WHEN** an agent retries an already-submitted `idempotencyKey` or identical active pending proposal, or a UI caller attempts to approve a proposal whose `previewHash` does not match, whose `baseRevision` is behind `currentRevision`, whose `expiresAt` has passed, or which was already approved, rejected, or cancelled
- **THEN** duplicate proposals fail with `409 duplicate-proposal`, stale revisions or tampered preview hashes fail with `409 revision-conflict`, expired proposals transition to `expired` and fail with `409 proposal-expired`, already-resolved proposals fail with `409 proposal-already-resolved`, and no storage mutation occurs

### Requirement: Distinct authenticated UI session required for approval and UI writes
The system SHALL require a distinct authenticated `HttpOnly SameSite=Strict` UI session cookie for `GET /api/v1/edits/proposals`, plus matching `x-daysplice-csrf` and same-origin loopback `Origin` headers for `POST .../approve`, `POST .../reject`, and all `/api/v1/edits/*` mutations, rejecting MCP tokens (`403`) and anonymous callers (`401`) even with a valid `Origin` header.

#### Scenario: Blocking MCP token replay and anonymous callers on approval and UI mutation routes
- **WHEN** an anonymous caller (even with a valid loopback `Origin` header) calls `GET /api/v1/edits/proposals` or any approval/mutation route, or a caller missing or forging `x-daysplice-csrf` calls `POST /api/v1/edits/proposals/:id/approve`, `POST /api/v1/edits/proposals/:id/reject`, or any `/api/v1/edits/*` mutation route, or an agent presenting its MCP Bearer token (even with a valid `Origin` header and even alongside a UI cookie + CSRF token) calls `/api/v1/edits/proposals`, `/api/v1/edits/proposals/:id/approve`, `/api/v1/edits/proposals/:id/reject`, or any `/api/v1/edits/*` mutation route
- **THEN** anonymous and missing/forged-CSRF mutation callers fail with `401 unauthorized`, MCP/Bearer callers fail with `403 forbidden`, `/api/v1/mcp/*` exposes no approval route, and the pending proposal remains untouched

### Requirement: Audited approval, atomic undo, and accessible Daysplice UI review workflow
The system SHALL persist proposal lifecycle and actor provenance in SQLite (with automatic pre-migration backup and in-memory parity) and the revision audit log, render an accessible **Agent approvals** panel in the Daysplice UI keeping proposed notes collapsed until expanded, refresh visible views immediately on approval or undo, and support atomic undo of approved MCP edits.

#### Scenario: End-to-end propose, review, approve, audit, UI refresh, cancel, and undo across a real MCP session
- **WHEN** a real MCP client proposes entry, project, and category edits over stdio, the person inspects the preview diff in the Daysplice UI **Agent approvals** panel (at `1440px`, `1024px`, and `390px` with keyboard controls and collapsed notes), approves or rejects proposals, inspects audit history showing the proposing token identity, and triggers Undo
- **THEN** approved edits commit atomically to SQLite and immediately refresh Day, Week, Organization, and Reports views (Observed stays unchanged), rejected and agent-cancelled proposals leave state unchanged while recording audit status, Undo atomically reverts the approved MCP edit and marks `undoneByRevision` in the audit trail, and the MCP client observes updated proposal status and timeline revision
