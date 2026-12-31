# Change: Approve, audit and undo MCP edits to entries, projects and categories (#24)

## Why

Authorized local AI agents should be able to propose edits to manual entries, corrections, hidden spans, field overrides, projects, and categories while keeping the person firmly in control. Every proposed change must be previewed against a specific revision, approved explicitly in an authenticated Daysplice UI session (never self-approved by replaying an MCP token), audited with actor provenance, and reversible via atomic undo without ever modifying raw ActivityWatch evidence.

## What Changes

- Extend versioned contracts (`src/contracts/mcp.ts`, `src/contracts/edits.ts`, `src/contracts/activityWatch.ts`) and fixtures (`fixtures/contracts/mcp-proposal.v1.json`, `fixtures/contracts/mcp-proposals-list.v1.json`) with:
  - Explicit opt-in write-proposal scopes (`write:entries`, `write:organization`; OFF by default; `DEFAULT_MCP_READ_SCOPES` stays read-only).
  - Strict proposal creation, preview diff, conflict summary, approval, rejection, cancellation, and audit revision schemas, plus additive error codes (`duplicate-proposal`, `proposal-expired`, `proposal-already-resolved`, `proposal-queue-full`).
  - Optional additive actor provenance fields on `RevisionSummaryV1` (`actorKind`, `actorTokenId`, `actorTokenLabel`, `proposalId`).
- Add SQLite migration v4 (`004_mcp_proposals_and_audit`, protected by automatic pre-migration online backup) and full `InMemoryTimelineRepository` parity in `src/server/storage/` for:
  - `agent_proposals` persistence with cryptographic SHA-256 `previewHash` binding, `baseRevision`, `expiresAt`, one-time status transitions (`pending` -> `approved` | `rejected` | `cancelled` | `expired`), idempotency/duplicate rejection, and queue-size cap.
  - Dry-run preview computation for all entry, span correction/hide/restore/override, project, and category edits without modifying raw ActivityWatch or mutating tables until approved.
  - Single-transaction atomic approval applying the exact stored command through `mutationEngine`, recording `actorKind: "mcp-approved"` provenance in `revision_log`, and supporting full atomic `undoLatest`.
- Add scoped MCP proposal routes on Fastify (`POST /api/v1/mcp/proposals`, `GET /api/v1/mcp/proposals`, `GET /api/v1/mcp/proposals/:proposalId`, `POST /api/v1/mcp/proposals/:proposalId/cancel`) enforcing `write:entries` / `write:organization`, per-token isolation, and note redaction unless `read:notes` is granted.
- Add strictly UI-session-authenticated approval/audit routes on Fastify (`GET /api/v1/edits/proposals`, `POST /api/v1/edits/proposals/:proposalId/approve`, `POST /api/v1/edits/proposals/:proposalId/reject`) requiring a distinct authenticated `HttpOnly SameSite=Strict` UI session cookie + CSRF header + same-origin loopback `Origin` and rejecting MCP and anonymous callers (`401`/`403`) even with a valid `Origin` header.
- Extend `src/mcp/` with opt-in (`DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true`, default `false`) write-proposal tools (`daysplice_propose_entry_edit`, `daysplice_propose_project_edit`, `daysplice_propose_category_edit`, `daysplice_list_proposals`, `daysplice_cancel_proposal`) while preserving strict read-only default mode.
- Add the accessible inline **Agent approvals** UI panel (`src/client/day-review/AgentApprovalsPanel.tsx`) and toolbar badge in `DayReview`, keeping proposed notes collapsed until expanded, clearly flagging stale/expired/conflicting proposals, refreshing timeline/catalog/reports immediately upon approval or undo, and showing full audit provenance.
- Update `docs/MCP.md`, `docs/DESIGN.md`, `README.md`, `AGENTS.md`, and `.coderabbit.yaml`, and add comprehensive unit, contract, server security, real MCP client, UI, and Playwright E2E tests plus synthetic screenshots.

## Out of Scope

- MCP assignment-ruleset dry-run proposals and dashboard approval (deferred to #25).
- Remote/networked MCP transports or multi-user authentication.
