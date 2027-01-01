## MODIFIED Requirements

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
