# Design: Bounded local MCP reads (#23)

## Architectural Decisions

### 1. Dedicated authenticated `/api/v1/mcp/*` Fastify surface
Fastify remains the single owner of SQLite (`TimelineStorageRepository`) and the single ActivityWatch HTTP adapter. Rather than letting the stdio MCP process call unredacted browser endpoints and redact client-side, Fastify exposes dedicated read-only `/api/v1/mcp/*` endpoints that:
- Require a valid `Authorization: Bearer <token>` verified via SHA-256 + `crypto.timingSafeEqual` against server-side user-configured MCP token records (`src/server/auth/mcpTokens.ts`).
- Enforce user-granted scopes strictly on the server—never trusting client headers, query parameters, or agent tool arguments.
- Reuse shared read helpers in `src/server/routes/routeHelpers.ts` (`readObservedTimelineForQuery`, `readEditedTimelineStateForQuery`, `readReportSummaryForQuery`) so Observed/Edited totals and report breakdowns match the browser UI to the exact millisecond.
- Apply pure domain redaction and result bounding (`src/domain/mcpProjection.ts`) before returning JSON responses.
- Reject non-GET/HEAD methods (`405 method-not-allowed`) and reject forged scope-override headers (`403 forbidden`).

In addition, registered MCP tokens (and any `dsp_mcp_`-prefixed token) are rejected with `403 forbidden` on non-MCP `/api/v1/*` routes so a scoped MCP token cannot bypass redaction by calling `/api/v1/activity`, `/api/v1/timeline`, `/api/v1/edits/*`, or `/api/v1/session`.

### 2. User-granted scope model and zero-side-channel redaction
Ten explicit scopes are defined in `src/contracts/mcp.ts`:
- Base read scopes (safe defaults when provisioning a read-only token): `read:devices`, `read:activity`, `read:timeline`, `read:organization`, `read:rules`, `read:reports`.
- Sensitive-field scopes (ALL OFF by default; opt-in by the local user only): `read:titles`, `read:urls`, `read:notes`, `read:rule-patterns`.

When a sensitive scope is not granted on the verified token:
- Window titles (`sources[].title`) are replaced with `title: null, titleRedacted: true` unconditionally (even when empty) so neither text nor presence leaks.
- Full sanitized URLs (`span.url`, `sources[].url`) are replaced with `url: null, urlRedacted: true` unconditionally (`site` host attribution remains available for UI-matching attribution breakdowns).
- Manual/correction entry notes (`edited.spans[].note`, `edited.entries[].note`) are replaced with `note: null, noteRedacted: true` unconditionally.
- Rule condition patterns (`rules[].conditions[].value`) are replaced with `value: null, valueRedacted: true` unconditionally, AND `assignmentExplanation.{project,category}.matchedConditions[].{pattern,summary}` plus rule-matched `.reason` strings are scrubbed so rule patterns never leak through timeline explanations.

### 3. Bounded ranges and bounded results with exact full-range totals
- Maximum query range is `min(14 days / 336 hours, config.activityWatch.maxRangeMs)`. Calendar-day queries (`date: YYYY-MM-DD`) use `resolveObservedTimelineRange` in `reportingTimeZone`, preserving 23-hour and 25-hour DST days. Half-open ranges exceeding 336 elapsed hours are rejected with `400 invalid-request`.
- Item arrays are bounded by strict Zod limits (`spans`/`entries`/`hiddenSpans`/`fieldOverrides`: default 100, max 250; nested `sources`/`sourceEventIds` per span: default 10, max 25; report breakdown rows: default 50, max 200; report intervals: default 50, max 250, min 0; catalogs `devices`/`projects`/`categories`/`rules`: default 100, max 200; pagination `offset`: 0..10000).
- Totals (`observed.totals`, `edited.totals`, `report.totals`) and breakdowns are always calculated over the full query range before slicing returned arrays, and `resultBounds` reports exact `{ totalCount, returnedCount, offset, limit, truncated }` metadata.
- The MCP HTTP client enforces a 256 KiB response body limit, a bounded request timeout, `redirect: "error"`, and a strict loopback-only URL + `/api/v1/mcp/*` path/query allowlist.

### 4. Standalone stdio MCP process and untrusted-content framing
- `src/mcp/` uses `@modelcontextprotocol/sdk` (`McpServer` + `StdioServerTransport` with `maxToolInputElements: 128` and `maxBufferSize: 1 MiB`) and never opens SQLite or contacts ActivityWatch directly.
- Token input is accepted only from `DAYSPLICE_MCP_TOKEN_FILE` (owner-only `0600` file on POSIX, preferred) or `DAYSPLICE_MCP_TOKEN` environment variable—never from CLI flags (`--token` is explicitly rejected so secrets never appear in process lists).
- All 8 tools are strictly read-only (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) with `z.strictObject` schemas that reject forged extra arguments.
- Every tool response returns both JSON `text` and schema-validated `structuredContent` carrying `privacyNotice` (`untrustedDataWarning`, `hostedModelForwardingWarning`, `redaction`, `untrustedFields`).
- When Fastify is offline or unreachable, the client returns a structured `service-offline` tool error instructing the person to start the local Daysplice service without ever touching SQLite.
- `stdout` is strictly reserved for MCP JSON-RPC frames; startup warnings go to `stderr` with zero secrets or captured data.
