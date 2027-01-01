## MODIFIED Requirements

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
