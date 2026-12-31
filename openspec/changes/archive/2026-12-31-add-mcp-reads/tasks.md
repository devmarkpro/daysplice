# Tasks: Expose bounded local ActivityWatch and Daysplice reads over MCP (#23)

- [x] 1. Contracts, fixtures, and pure domain redaction/bounding
  - [x] 1.1 Add `src/contracts/mcp.ts` (exported from `src/contracts/index.ts`) with v1 scopes, bounds constants, strict tool/HTTP query schemas, redacted response schemas, privacy notice, and error codes.
  - [x] 1.2 Add versioned JSON contract fixtures under `fixtures/contracts/` (`mcp-capabilities.v1.json`, `mcp-observed-activity.v1.json`, `mcp-edited-timeline.v1.json`, `mcp-rules.v1.json`, `mcp-report-summary.v1.json`) and contract validation tests (`tests/contracts/mcp.contract.test.ts`).
  - [x] 1.3 Add pure domain projection/redaction/slicing helpers in `src/domain/mcpProjection.ts` (exported from `src/domain/index.ts`) with unit tests (`tests/domain/mcpProjection.test.ts`) verifying zero-leak default redaction of titles, URLs, notes, rule condition values, and rule explanation patterns plus full-range total preservation under slicing.

- [x] 2. Fastify scoped local MCP token auth and read-only `/api/v1/mcp/*` routes
  - [x] 2.1 Add `src/server/auth/mcpTokens.ts` (SHA-256 + `timingSafeEqual`, expiry, revocation, scope checking, `dsp_mcp_` prefix generation/detection) and update `src/server/config.ts` (`mcpTokens` in owner-only `config.json`, `DAYSPLICE_MCP_TOKEN` / `DAYSPLICE_MCP_SCOPES`, sanitized `toPublicServerConfig`).
  - [x] 2.2 Add CLI token generator (`src/server/auth/mcpTokenCli.ts` + `npm run mcp:token`) outputting a 256-bit `dsp_mcp_...` token and `tokenSha256` config snippet with safe default read-only scopes.
  - [x] 2.3 Extract shared read helpers in `src/server/routes/routeHelpers.ts` and register authenticated read-only `/api/v1/mcp/*` routes (`src/server/routes/mcp.ts`) enforcing token auth, required scopes, forged-header rejection, range/result bounds, and server-side redaction.
  - [x] 2.4 Update `src/server/app.ts` to inject `mcpTokenManager`, block registered/`dsp_mcp_` MCP tokens on non-MCP `/api/v1/*` routes, extend Fastify log redaction paths for tokens and rule patterns, and enforce `GET`/`HEAD` only on `/api/v1/mcp/*`.

- [x] 3. Standalone local stdio MCP server (`src/mcp/`) and build/lint boundaries
  - [x] 3.1 Add `src/mcp/config.ts` (loopback URL validation, owner-only `DAYSPLICE_MCP_TOKEN_FILE` / `DAYSPLICE_MCP_TOKEN` loading, `--token` CLI flag rejection) and `src/mcp/apiClient.ts` (allowlisted `/api/v1/mcp/*` requests, `redirect: "error"`, timeout, 256 KiB response cap, clear `service-offline` errors).
  - [x] 3.2 Add `src/mcp/server.ts` and `src/mcp/main.ts` registering all 8 read-only MCP tools via `@modelcontextprotocol/sdk` (`McpServer` + `StdioServerTransport`, `maxToolInputElements: 128`, `maxBufferSize: 1 MiB`, stderr-only privacy warning).
  - [x] 3.3 Add `tsconfig.mcp.json`, update `package.json` (`build:mcp`, `build`, `typecheck`, `mcp`, `mcp:token`), update `eslint.config.mjs` to isolate `src/mcp/` (no SQLite, Fastify, React, `src/server/`, `src/client/`, or direct `fetch` outside `src/mcp/apiClient.ts`), and extend `tests/boundaries/portable-boundaries.test.ts`.

- [x] 4. Comprehensive tests and documentation
  - [x] 4.1 Add server route security and parity tests (`tests/server/mcp.routes.test.ts`) covering token auth, forged/expired/revoked tokens, narrow scopes, forged scope headers, forged query params, route confusion (MCP token on UI/non-MCP routes), log redaction, and method rejection.
  - [x] 4.2 Add real MCP client interoperability tests (`tests/mcp/mcp.client.test.ts` via `InMemoryTransport` and `StdioClientTransport` against `src/mcp/main.ts`, plus post-build `e2e/mcp.spec.ts` against built `dist/mcp/mcp/main.js`, `dist/server/server/main.js`, and `mcpTokenCli.js`) comparing every MCP read tool against UI API responses over synthetic data, verifying default redaction, selective user-granted scopes, forged argument rejection, DST/range/result/byte bounds, read-only write rejection, and offline Fastify error handling.
  - [x] 4.3 Document stdio setup, token creation, scopes, tool schemas, capabilities, privacy warnings, and error handling in `docs/MCP.md`, and update `README.md`, `AGENTS.md`, `docs/STACK.md`, and `.coderabbit.yaml`.
  - [x] 4.4 Run full `npm run check`, independent Air reviewer, dedicated Air security reviewer, and local CodeRabbit CLI review; resolve all validated findings; archive OpenSpec change once verified.
