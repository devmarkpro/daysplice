# mcp-reads Specification

## Purpose

Expose bounded, read-only local ActivityWatch and Daysplice reads over a local stdio MCP server backed exclusively by authenticated loopback Fastify endpoints using scoped user-granted tokens, default redaction of private fields, untrusted-content framing, and exact total parity with the web UI.

## Requirements

### Requirement: Scoped local MCP token authentication and loopback Fastify isolation
The system SHALL authenticate every MCP read request at the local Fastify service (`/api/v1/mcp/*`) using a user-provisioned local Bearer token verified in constant time against server-side configuration, enforce user-granted scopes strictly on the server, reject MCP tokens on non-MCP and UI mutation/session routes, and keep the stdio MCP process completely isolated from SQLite and ActivityWatch.

#### Scenario: Authenticating with a user-provisioned scoped local token over loopback Fastify
- **WHEN** a local MCP server configured with a valid user-provisioned token (via owner-only `DAYSPLICE_MCP_TOKEN_FILE` or `DAYSPLICE_MCP_TOKEN`, matched against server-side `mcpTokens` hash/token config) invokes `daysplice_get_capabilities` or a permitted read tool against loopback Fastify
- **THEN** Fastify validates the token using SHA-256 and `timingSafeEqual`, checks the token's server-side scopes, serves responses with `Cache-Control: no-store`, never logs the token secret or hash, and never opens SQLite from the MCP process

#### Scenario: Rejecting missing, malformed, forged, expired, revoked, or narrow-scope tokens and blocking route confusion
- **WHEN** a caller sends a missing, non-Bearer, tampered, expired, or revoked token to `/api/v1/mcp/*`, calls an endpoint whose required scope is absent from the token, sends a forged scope-override header, or presents an MCP token on `/api/v1/session`, `/api/v1/edits/*` mutations, or non-MCP `/api/v1/*` read routes (even with a valid loopback `Origin` header)
- **THEN** Fastify rejects missing/invalid/expired/revoked tokens with `401 unauthorized`, rejects a missing `read:ai` grant with `403 insufficient-scope`, rejects other missing scopes, forged scope headers and MCP-token use on non-MCP or UI routes with `403 forbidden`, and never invokes ActivityWatch or mutates storage

#### Scenario: Reporting a clear offline error when Fastify is unavailable without opening SQLite
- **WHEN** an MCP client invokes any read tool while the local Daysplice Fastify service is stopped or unreachable
- **THEN** the MCP server returns a clear `service-offline` tool error explaining how to start the local service and confirming that MCP never opens SQLite directly

### Requirement: Read-only MCP tools with exact UI evidence and total parity
The MCP server SHALL expose read-only tools for capabilities, devices, observed activity, edited timeline, projects, categories, rules, and core report breakdowns using the exact same Fastify evidence, interval reconstruction, rule evaluation, and report calculations as the browser UI, and SHALL reject all write operations in read-only mode.

#### Scenario: Comparing MCP read tool outputs with UI endpoints over synthetic data
- **WHEN** a real MCP client calls `daysplice_get_capabilities`, `daysplice_list_devices`, `daysplice_get_observed_activity`, `daysplice_get_edited_timeline`, `daysplice_list_projects`, `daysplice_list_categories`, `daysplice_list_rules`, and `daysplice_get_report_summary` against a running loopback Daysplice service backed by synthetic ActivityWatch data, edits, overrides, projects, categories, and rules
- **THEN** observed totals, edited totals, active/idle/unknown/hidden/unassigned/unattributed durations, project/category catalogs, rule metadata, and report category/project/attribution/daily breakdowns match the UI API responses to the exact millisecond while keeping Observed and Edited totals labeled independently

#### Scenario: Rejecting write operations and unknown write tools in read-only mode
- **WHEN** an MCP client lists available tools or attempts to invoke a write tool (such as creating/updating/deleting entries, projects, categories, or replacing rules) or sends `POST`, `PUT`, `PATCH`, or `DELETE` to `/api/v1/mcp/*`
- **THEN** `tools/list` advertises only read-only tools (`readOnlyHint: true`, `destructiveHint: false`), `daysplice_get_capabilities` reports `mode: "read-only"` and `writesEnabled: false`, unregistered write tool calls return an MCP tool error without mutating storage, and non-GET/HEAD requests to `/api/v1/mcp/*` fail with `405 method-not-allowed`

### Requirement: Bounded ranges, bounded result sizes, and prevention of arbitrary upstream calls
The system SHALL enforce strict upper bounds on raw and focus queries (maximum 14 days / 336 elapsed hours), aggregate calendar rollups and saved Narratives (maximum 366 calendar days), and response item/byte sizes across both Fastify `/api/v1/mcp/*` and MCP tool schemas. It SHALL compute authoritative totals over the full requested range before slicing returned arrays and block arbitrary upstream URL, path, bucket or HTTP method pass-through.

#### Scenario: Enforcing range and result-size bounds while preserving full-range totals
- **WHEN** an MCP client queries a raw or focus range exceeding 336 elapsed hours, supplies an out-of-range `limit`/`rowLimit`/`intervalLimit`/`maxSourcesPerSpan`/`offset`, or requests a dense day/week whose spans, sources, or report intervals exceed the requested limit
- **THEN** oversized ranges and out-of-range limits are rejected with `invalid-request`, valid bounded queries slice returned item arrays according to `limit`/`offset` and `maxSourcesPerSpan`, `resultBounds` accurately reports `totalCount`, `returnedCount`, `offset`, `limit`, and `truncated`, and top-level Observed, Edited, and Report totals still equal the exact full-range UI totals

#### Scenario: Reading a leap year without raw activity
- **WHEN** an MCP client requests 366 calendar days with the reports grant
- **THEN** it receives aggregate calendar totals without raw activity text, while a 367-day request fails validation

#### Scenario: Blocking arbitrary upstream requests, non-loopback targets, and redirect or path-traversal attempts
- **WHEN** the MCP server is configured with a non-loopback service URL, a URL containing credentials/query/fragment/traversal, or receives unexpected path/bucket/URL parameters or HTTP redirects
- **THEN** non-loopback or malformed service URLs fail fast at startup, `src/mcp/apiClient.ts` permits only allowlisted `/api/v1/mcp/*` static paths and query keys with `redirect: "error"` and a 256 KiB response size cap, and unexpected tool arguments are rejected by `z.strictObject`

### Requirement: Default sensitive-field redaction, user-granted scope control, and untrusted-content warnings
The system SHALL redact captured window titles, full web URLs, manual/correction entry notes, and assignment rule patterns (including rule explanation patterns) by default with zero existence side-channels, release each sensitive field category only when its matching scope is explicitly granted by the user in server-side token configuration, reject forged access expansion arguments, and warn about untrusted captured content and hosted-model forwarding.

#### Scenario: Redacting titles, URLs, notes, and rule patterns by default
- **WHEN** an MCP client reads observed activity, edited timeline, and rules using a default read-only token without `read:titles`, `read:urls`, `read:notes`, or `read:rule-patterns`
- **THEN** every source `title`, span/source `url`, manual entry/span `note`, rule condition `value`, and rule explanation matched `pattern`/`summary`/`reason` pattern is redacted to `null` / redacted summary with explicit `*Redacted: true` flags regardless of whether the underlying field was empty or populated, and none of the original sensitive strings appear anywhere in the serialized MCP response

#### Scenario: Expanding sensitive access strictly through user-granted scopes and rejecting forged requests
- **WHEN** an agent passes forged arguments (such as `includeTitles`, `includeUrls`, `includeNotes`, `includeRulePatterns`, `scopes`, or `redact: false`) or forged headers to expand sensitive access, versus when the local user explicitly configures a token with a specific sensitive scope (for example `read:titles` only, or `read:notes` + `read:rule-patterns`)
- **THEN** forged arguments and headers are rejected without leaking any sensitive field, while a user-granted scope releases only its corresponding sensitive category and keeps all ungranted categories strictly redacted

#### Scenario: Framing captured content as untrusted data and warning about hosted-model forwarding
- **WHEN** the MCP server starts over stdio and handles tool calls containing prompt-injection-like text inside captured titles, labels, notes, or rule names
- **THEN** startup stderr and every tool response include an explicit warning that a connected MCP client may forward results to a hosted AI model and that captured activity text is untrusted data, `privacyNotice.untrustedFields` names the untrusted fields in the payload, and `stdout` emits only valid MCP JSON-RPC frames

### Requirement: Documented stdio setup, CLI token provisioning, and portable layer boundaries
The repository SHALL document stdio client setup, token provisioning, scopes, tool schemas, capabilities, privacy warnings, and error handling, and SHALL enforce TypeScript and ESLint boundaries keeping `src/mcp/` decoupled from SQLite, Fastify, React, `src/server/`, and `src/client/`.

#### Scenario: Verifying MCP layer isolation and CLI token safety
- **WHEN** static boundary checks (`npm run lint`, `npm run typecheck`, boundary tests) and stdio startup checks run
- **THEN** ESLint blocks `node:sqlite`, SQLite drivers, Fastify, React, `src/server/`, `src/client/`, and direct `fetch`/`node:http` outside `src/mcp/apiClient.ts` inside `src/mcp/`, `src/mcp/main.ts` rejects `--token` CLI flags to prevent process-list leaks, `DAYSPLICE_MCP_TOKEN_FILE` enforces owner-only `0600` permissions on POSIX, and `docs/reference/mcp.md`, `docs/guide/agent-and-ai.md`, `AGENTS.md`, and `.coderabbit.yaml` document the setup, boundaries, and commands

### Requirement: Separately grant watcher context
The service SHALL require an explicit non-default watcher scope to read minimized watcher context, enforce field restrictions and return bounded results for one device and day through both MCP transports.

#### Scenario: Existing or explicitly scoped tokens
- **WHEN** an agent requests watcher fields with a default token or a token with explicit permission
- **THEN** only the separately authorized request can receive permitted values, and neither request can choose an upstream bucket or bypass a redaction decision
