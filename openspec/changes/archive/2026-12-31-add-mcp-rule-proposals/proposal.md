# Change: Preview and approve MCP rule revisions (#25)

## Why
Users with an authorized local MCP assistant want the assistant to suggest deterministic assignment ruleset updates from observed patterns, without silently reclassifying past or future activity history. Rule changes affect all history at read time, so an MCP proposal must run the exact same read-only dry-run preview, manual-override precedence, and all-history scope warning as the Daysplice Rules UI, bind approval to both rule/edit revision and sampled activity inputs, and support human-only dashboard approval, audit provenance, cancellation, expiry, and atomic rollback.

## What Changes
- **Contracts & scopes (`src/contracts/`)**:
  - Add `"write:rules"` to `MCP_WRITE_PROPOSAL_SCOPES` (disabled by default in `DEFAULT_MCP_READ_SCOPES`), add `"daysplice_propose_rule_revision"` to `MCP_WRITE_PROPOSAL_TOOL_DEFINITIONS`, add `"rules"` to `agentProposalDomainV1Schema` and `"replace-rules"` to `agentProposalOperationV1Schema`, add `RULES_APPLY_SCOPE_WARNING`, and extend `agentProposalPreviewV1Schema` with strictly additive optional `rulesPreview` (carrying the shared dry-run summary, redacted/unredacted examples, proposed rule summaries, `sampleEvidenceHash`, and `scopeWarning`).
  - Add versioned JSON fixture `fixtures/contracts/mcp-rule-proposal.v1.json`.
- **Shared dry-run & storage (`src/server/`)**:
  - Extract a single shared server helper computing `previewAssignmentRuleset` + deterministic SHA-256 `sampleEvidenceHash` used identically by `POST /api/v1/edits/rules/preview` and `POST /api/v1/mcp/proposals` (`operation: "replace-rules"`).
  - Require `write:rules` + `read:rules` + `read:timeline` scopes on MCP rule proposals, reject invalid candidate rules (`400 invalid-request`) without queuing, bind `previewHash` to `baseRevision` and `sampleEvidenceHash`, redact rule patterns/condition values on MCP responses unless `read:rule-patterns` is granted, and re-verify both `baseRevision === currentRevision` and live `sampleEvidenceHash` during authenticated UI approval (`409 revision-conflict` on stale rule/edit/override or ActivityWatch input drift).
  - Reuse SQLite v4 `agent_proposals` (`domain = 'rules'`) and `revision_log` (`actor_kind = 'mcp-approved'`) with full InMemory parity and atomic Undo rollback preserving manual overrides.
- **Opt-in stdio MCP tool (`src/mcp/`)**:
  - Register `daysplice_propose_rule_revision` only when `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true` (keeping default read-only mode at 8 tools), with zero MCP approve tool.
- **Daysplice UI (`src/client/`)**:
  - Render pending rule proposals inside **Agent approvals & audit** with the shared all-history scope warning, 4-metric dry-run summary (`totalActiveSpans`, `matchedSpanCount`, `changedSpanCount`, `manualOverrideConflictCount`), collapsed-by-default proposed rules disclosure, before/after examples table with `Manual override preserved` badges, Approve/Reject actions, audit provenance, and atomic Undo rollback refreshing Day, Week, Rules, and Reports immediately.

## Impact
- Closes #25 (`06 · Agent access` milestone).
- Reuses SQLite schema v4 (`domain IN ('entries', 'organization', 'rules')`) with zero breaking schema migration.
- Keeps raw ActivityWatch immutable, default MCP access strictly read-only, and manual Edited overrides untouched across apply and rollback.
