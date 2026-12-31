# Tasks: Preview and approve MCP rule revisions (#25)

- [x] 1. Contracts and fixtures for MCP rule revision proposals
  - [x] 1.1 Add `RULES_APPLY_SCOPE_WARNING` in `src/contracts/rules.ts`, add `"write:rules"` and `"daysplice_propose_rule_revision"` in `src/contracts/mcp.ts`, and extend `src/contracts/mcpProposals.ts` (`domain: "rules"`, `operation: "replace-rules"`, `mcpProposeRuleRevisionToolInputV1Schema`, additive `rulesPreview` schema with pattern/value redaction invariants).
  - [x] 1.2 Add `fixtures/contracts/mcp-rule-proposal.v1.json`, update `fixtures/README.md`, and extend `tests/contracts/mcp.contract.test.ts`.

- [x] 2. Shared dry-run preview engine, `sampleEvidenceHash`, storage binding, and redaction
  - [x] 2.1 Extract shared `computeRulesDryRunPreview` and `computeSampleEvidenceHash` in `src/server/routes/routeHelpers.ts`, and wire `POST /api/v1/edits/rules/preview` to use it directly.
  - [x] 2.2 Extend `src/server/storage/repository.ts` and `src/server/storage/proposalEngine.ts` to support `operation: "replace-rules"` dry-run preview storage, canonical command hashing, `sampleEvidenceHash` binding inside `previewHash`, `read:rule-patterns` redaction in `redactAgentProposalForMcp`, atomic approval via `executeReplaceRules` with `mcp-approved` actor provenance, and atomic Undo preserving manual overrides (SQLite + InMemory parity).
  - [x] 2.3 Extend `tests/server/storage.proposals.test.ts` verifying SQLite/InMemory parity for `replace-rules` proposal create, preview binding, stale revision, expiry, cancel, reject, approve, audit provenance, and Undo preserving manual overrides.

- [x] 3. Fastify scoped MCP rule proposal creation and stale rule/input approval checks
  - [x] 3.1 Update `src/server/routes/mcp.ts` so `POST /api/v1/mcp/proposals` with `replace-rules` requires `write:rules` + `read:rules` + `read:timeline`, enforces the 14-day range cap, calls shared `computeRulesDryRunPreview`, rejects invalid rules (`400 invalid-request`) without queuing, and redacts patterns unless `read:rule-patterns` is granted.
  - [x] 3.2 Update `src/server/routes/edits.ts` so `POST /api/v1/edits/proposals/:proposalId/approve` re-verifies live ActivityWatch `sampleEvidenceHash` (rejecting drifted input evidence or unavailable upstream with `409 revision-conflict`) alongside revision, previewHash, expiry, one-time use, and revoked-token checks.
  - [x] 3.3 Extend `tests/server/mcp.proposals.routes.test.ts` testing exact UI vs MCP dry-run parity on the same sample, `write:rules` + `read:rules` + `read:timeline` scope enforcement, `read:rule-patterns` redaction, invalid rule rejection, stale rule revision rejection, drifted ActivityWatch sample input rejection, cancel, expiry, approve, audit, and rollback preserving manual overrides.

- [x] 4. Opt-in MCP stdio `daysplice_propose_rule_revision` tool (`src/mcp/`)
  - [x] 4.1 Update `src/mcp/server.ts` to register `daysplice_propose_rule_revision` only when `allowWriteProposals: true`, keeping default read-only mode at 8 tools and allowing bounded complexity (`2048` elements) for multi-rule drafts.
  - [x] 4.2 Extend `tests/mcp/mcp.client.test.ts` testing `daysplice_propose_rule_revision` over real MCP client sessions (parity, redaction, cancel, expiry, UI approval, audit, and Undo rollback preserving manual overrides).

- [x] 5. Daysplice UI rule proposal preview/approval rendering, E2E, screenshots, docs, and reviews
  - [x] 5.1 Update `src/client/day-review/RulesPanel.tsx` to reuse `RULES_APPLY_SCOPE_WARNING` and enhance `src/client/day-review/AgentApprovalsPanel.tsx` + CSS module to render `rulesPreview` (scope warning, 4 dry-run metrics, collapsed-by-default proposed rules disclosure, before/after examples table with `Manual override preserved` badges).
  - [x] 5.2 Extend `tests/client/agentApprovals.ui.test.tsx` and `e2e/mcp-proposals.spec.ts` testing UI vs built stdio MCP rule proposal parity on the same synthetic sample with manual overrides, cancel, stale rejection, UI approval, Day/Week/Reports reclassification, audit history, Undo rollback preserving manual overrides, and synthetic screenshots at `1440px`, `1024px`, and `390px`.
  - [x] 5.3 Update `docs/MCP.md`, `docs/DESIGN.md`, `README.md`, and `AGENTS.md`.
  - [x] 5.4 Run full `npm run check`, independent Air regular reviewer, dedicated Air security reviewer, and local CodeRabbit CLI review; resolve all validated findings; archive OpenSpec change; open signed PR and verify green CI + Sonar zero issues/hotspots before merge.
