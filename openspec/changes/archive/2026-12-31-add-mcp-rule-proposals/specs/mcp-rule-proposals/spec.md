# mcp-rule-proposals Specification

## Purpose

Allow authorized local MCP agents to preview and propose assignment ruleset revisions using the exact same dry-run engine, manual-override precedence, and all-history scope warning as the Daysplice UI, requiring separate authenticated dashboard approval bound to both storage revision and sampled activity inputs, with full audit provenance, cancellation, expiry, and atomic rollback.

## ADDED Requirements

### Requirement: Shared read-only dry-run preview, manual override behavior, and scope warning
The system SHALL require `write:rules` (paired with `read:rules`, `read:timeline`, and `read:organization`; plus `read:titles`/`read:urls` for `title`/`url` conditions) and `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true` for MCP rule proposals, run the exact same read-only dry-run preview engine and manual-override precedence as the UI, surface the shared scope warning, reject invalid or oversized drafts without queuing, and redact rule patterns without `read:rule-patterns`.

#### Scenario: Parity between UI and MCP rule previews on the same synthetic sample with manual overrides
- **WHEN** the UI runs `POST /api/v1/edits/rules/preview` and an authorized MCP client runs `daysplice_propose_rule_revision` with the same candidate ruleset and sample query over synthetic activity containing an existing manual field override
- **THEN** both return identical `summary` metrics (`totalActiveSpans`, `matchedSpanCount`, `changedSpanCount`, `changedProjectCount`, `changedCategoryCount`, `manualOverrideConflictCount`, `ruleMatchCounts`) and identical before/after `examples` preserving manual overrides, the MCP proposal includes `RULES_APPLY_SCOPE_WARNING`, MCP responses redact condition patterns without `read:rule-patterns`, invalid rules fail with `400 invalid-request` without queuing, and saved rules and ActivityWatch remain unchanged

### Requirement: Separate dashboard approval rejecting stale rule and input revisions
The system SHALL require a person to approve MCP rule proposals in an authenticated Daysplice UI session (`HttpOnly SameSite=Strict` cookie + `x-daysplice-csrf` + same-origin loopback `Origin`) bound to `previewHash`, `baseRevision`, `sampleEvidenceHash`, and `expiresAt`, and SHALL reject MCP self-approval, anonymous callers, expired or resolved proposals, stale storage revisions (rules, entries, overrides, or catalog), and drifted ActivityWatch sample inputs.

#### Scenario: Rejecting stale rule revisions, drifted sample activity inputs, expired proposals, and unauthorized approvals
- **WHEN** a pending rule proposal exists and either the stored ruleset/overrides/entries advance `currentRevision`, the sampled ActivityWatch evidence changes before approval, the proposal expires past `expiresAt`, or an MCP token or anonymous caller attempts approval
- **THEN** stale revision or drifted ActivityWatch sample input approvals fail with `409 revision-conflict`, expired proposals transition to `expired` and fail with `409 proposal-expired`, MCP tokens fail with `403 forbidden`, anonymous/missing-CSRF callers fail with `401 unauthorized`, and active rules remain unchanged

### Requirement: Audit provenance, cancellation, approval apply, and atomic rollback via UI and MCP
The system SHALL support agent cancellation and UI rejection before approval, commit approved rule proposals atomically with `actorKind: "mcp-approved"` provenance, immediately refresh Day, Week, Rules, and Reports views across all history while preserving manual overrides, and support atomic Undo rollback restoring the prior ruleset and preserving manual overrides.

#### Scenario: End-to-end rule propose, cancel, expiry, UI approval, audit, reclassification, and rollback
- **WHEN** a real MCP client proposes rule revisions over stdio, cancels one proposal, lets another expire, and a person inspects the remaining proposal's scope warning, dry-run summary, collapsed rules disclosure, and examples in **Agent approvals**, approves it, inspects reclassified Day/Week/Reports views and audit history, and triggers Undo
- **THEN** cancelled and expired proposals leave rules unchanged and report accurate statuses to UI and MCP, approved rules reclassify non-overridden spans immediately while keeping manual overrides intact, the revision audit log records `mcp-approved` token provenance, and Undo atomically restores the prior ruleset while preserving manual overrides and recording `undoneByRevision`
