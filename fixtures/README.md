# Daysplice fixtures

All files under `fixtures/` use invented, deterministic data in plain versioned JSON so contributors, CI, and alternative host runtimes can verify the same behavior without touching a real ActivityWatch database.

## Files

| File | Schema (`src/contracts/`) | Purpose |
| --- | --- | --- |
| `fixtures/contracts/health.v1.json` | `healthResponseV1Schema` | Health wire contract (`GET /api/v1/health`, v1.0). |
| `fixtures/contracts/devices.v1.json` | `devicesResponseV1Schema` | Discovered ActivityWatch devices wire contract (`GET /api/v1/devices`, v1.0). |
| `fixtures/contracts/device-activity.v1.json` | `deviceActivityResponseV1Schema` | Bounded device window and idle evidence wire contract (`GET /api/v1/activity`, v1.0). |
| `fixtures/contracts/timeline.v1.json` | `timelineResponseV1Schema` | Canonical reconstructed observed timeline wire contract (`GET /api/v1/timeline`, v1.0). |
| `fixtures/contracts/browser-attribution.v1.json` | `timelineResponseV1Schema` | Observed timeline with optional browser-to-website attribution and private-session fallback (`GET /api/v1/timeline`, v1.0). |
| `fixtures/contracts/api-error.v1.json` | `apiErrorResponseV1Schema` | Sanitized API error envelope contract (v1.0). |
| `fixtures/contracts/ui-session.v1.json` | `uiSessionResponseV1Schema` | Authenticated UI session and CSRF token contract (`GET`/`POST /api/v1/session`, v1.0). |
| `fixtures/contracts/edit-mutation.v1.json` | `editMutationResponseV1Schema` | Timeline edit mutation result contract (`/api/v1/edits/*`, v1.0). |
| `fixtures/contracts/edit-split-mutation.v1.json` | `editMutationResponseV1Schema` | Atomic entry split mutation result contract (`POST /api/v1/edits/entries/:entryId/split`, v1.0). |
| `fixtures/contracts/edit-merge-mutation.v1.json` | `editMutationResponseV1Schema` | Atomic entry merge mutation result contract (`POST /api/v1/edits/entries/merge`, v1.0). |
| `fixtures/contracts/edited-timeline.v1.json` | `editedTimelineResponseV1Schema` | Combined immutable Observed and computed Edited timeline contract (`GET /api/v1/edits/timeline`, v1.0). |
| `fixtures/contracts/edit-revisions.v1.json` | `revisionsResponseV1Schema` | Monotonic revision history contract (`GET /api/v1/edits/revisions`, v1.0). |
| `fixtures/contracts/entry-conflict.v1.json` | `entryConflictResponseV1Schema` | Structured competing-edit conflict contract (`409 entry-conflict`, v1.0). |
| `fixtures/contracts/organization.v1.json` | `organizationResponseV1Schema` | Flat projects and reusable global categories catalog contract (`GET /api/v1/edits/organization`, v1.0). |
| `fixtures/contracts/rules.v1.json` | `rulesResponseV1Schema` | Ordered deterministic assignment ruleset contract (`GET`/`PUT /api/v1/edits/rules`, v1.0). |
| `fixtures/contracts/rules-preview.v1.json` | `rulesPreviewResponseV1Schema` | Read-only ruleset dry-run diff and match explanation contract (`POST /api/v1/edits/rules/preview`, v1.0). |
| `fixtures/contracts/report-summary.v1.json` | `reportSummaryResponseV1Schema` | Shared activity report totals, breakdowns, and drill-down intervals contract (`GET /api/v1/reports/summary`, v1.0). |
| `fixtures/contracts/mcp-capabilities.v1.json` | `mcpCapabilitiesResponseV1Schema` | Read-only local MCP capability, scope, bound, and privacy-warning contract (`GET /api/v1/mcp/capabilities`, v1.0). |
| `fixtures/contracts/mcp-observed-activity.v1.json` | `mcpObservedActivityResponseV1Schema` | Bounded, default-redacted MCP observed activity contract (`GET /api/v1/mcp/activity`, v1.0). |
| `fixtures/contracts/mcp-edited-timeline.v1.json` | `mcpEditedTimelineResponseV1Schema` | Bounded, default-redacted MCP edited timeline contract (`GET /api/v1/mcp/timeline`, v1.0). |
| `fixtures/contracts/mcp-rules.v1.json` | `mcpRulesResponseV1Schema` | Bounded, default-redacted MCP assignment rules contract (`GET /api/v1/mcp/rules`, v1.0). |
| `fixtures/contracts/mcp-report-summary.v1.json` | `mcpReportSummaryResponseV1Schema` | Bounded MCP core report summary and breakdown contract (`GET /api/v1/mcp/reports/summary`, v1.0). |
| `fixtures/contracts/mcp-proposal.v1.json` | `mcpProposalResponseV1Schema` | Scoped MCP edit proposal and preview contract (`POST /api/v1/mcp/proposals`, v1.0). |
| `fixtures/contracts/mcp-rule-proposal.v1.json` | `mcpProposalResponseV1Schema` | Scoped MCP rule revision dry-run proposal and default-redacted preview contract (`POST /api/v1/mcp/proposals` with `replace-rules`, v1.0). |
| `fixtures/contracts/mcp-proposals-list.v1.json` | `mcpProposalsListResponseV1Schema` | Scoped, bounded, default-redacted MCP own-token proposals list contract (`GET /api/v1/mcp/proposals`, v1.0). |
| `fixtures/contracts/ui-agent-proposals.v1.json` | `uiAgentProposalsResponseV1Schema` | Authenticated Daysplice UI agent approvals and audit list contract (`GET /api/v1/edits/proposals`, v1.0). |
| `fixtures/contracts/interval-vectors.v1.json` | `intervalVectorSuiteV1Schema` | Runtime-independent inputs and expected outputs for half-open interval clipping, overlaps, duplicate evidence, idle conflicts, missing coverage, midnight crossings, both DST transitions (23-hour and 25-hour days), sub-minute rounding, arbitrary ranges, and multi-device isolation. |
| `fixtures/synthetic/dense-week.v1.json` | `syntheticActivityDatasetV1Schema` | Deterministic 7-day synthetic ActivityWatch dataset (`2026-03-09` through `2026-03-15` in `America/New_York`) across three invented devices for fake-upstream testing, design system states, and demo mode. |

## Interval vector rules (v1.0)

Any runtime running `fixtures/contracts/interval-vectors.v1.json` must follow the rules declared in the suite header:

1. **Half-open intervals `[start, end)`**: timestamps are UTC ISO-8601 instants and `end` is strictly after `start`. Shared boundaries are never counted twice.
2. **Canonical day boundaries**: `local-day` queries derive consecutive local midnights in `reportingTimeZone`, producing 23-hour spring-forward and 25-hour fall-back days where DST applies.
3. **Idle wins conflicts**: when an `afk` interval overlaps a `not-afk` interval or window event, the overlapping slice is `idle`.
4. **Missing coverage is unknown**: a window slice without any covering idle status is `unknown` (`reason: "missing-idle-status"`) and keeps its window `sources` for inspection while counting zero active time. A `not-afk` slice without any covering window event is `unknown` (`reason: "missing-window-data"`) with an empty `sources` array.
5. **Most recently started window owns overlaps**: when window events overlap on the selected device, the event with the latest `originalStart` owns the sub-interval. Ties break by latest `originalEnd`, then lexicographically greater `eventId`.
6. **Contiguous span merging**:
   - Touching `active` slices with the same `app`, optional attributed `site`, effective `projectId`, effective `categoryId`, and winning rules merge into one span while retaining chronological `sources`; adjacent same-app slices split whenever effective project or category changes.
   - Touching `idle` slices merge into one `idle` span.
   - Touching `unknown` slices with the same `reason` merge into one `unknown` span (even across different apps when `reason` is `"missing-idle-status"`).
7. **Source coalescing and ID ordering**: contiguous elementary slices owned by the same window `eventId` coalesce back into one entry in `sources`. Every `sourceEventIds` list on `idle` and `unknown` spans contains unique IDs sorted lexicographically ascending (matching the unique `eventId`s of `sources` for `"missing-idle-status"`).
8. **Continuation flags**: `continuesBefore` is true when a segment touches `rangeStart` and an underlying contributing event has `originalStart < rangeStart`; `continuesAfter` is true when a segment touches `rangeEnd` and an underlying contributing event has `originalEnd > rangeEnd`.
9. **Sum before rounding**: totals (`activeMs`, `idleMs`, `unknownMs`) sum exact elapsed milliseconds before any display rounding.

## Data hygiene

Never place personal exports, real window titles, private URLs, email addresses, home directory paths, or local tokens in `fixtures/`. Every entry here uses invented project names (`Atlas`, `Orbit`, `Beacon`, `Foundry`, `Loom`, `Meridian`) and generic tool names.
