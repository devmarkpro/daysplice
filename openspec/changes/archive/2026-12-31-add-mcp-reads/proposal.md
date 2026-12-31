# Change: Expose bounded local ActivityWatch and Daysplice reads over MCP (#23)

## Why

Local AI coding and productivity assistants should be able to answer time-tracking questions using the exact same ActivityWatch evidence, Observed and Edited interval calculations, organization catalogs, assignment rules, and report totals that the person sees in Daysplice—without opening SQLite directly, without creating a second public listener, and without leaking private window titles, URLs, notes, or rule patterns by default.

## What Changes

- Add versioned MCP v1 contracts and fixtures (`src/contracts/mcp.ts`, `fixtures/contracts/mcp-*.v1.json`) defining user-granted read scopes, strict tool input schemas, bounded response envelopes, privacy/untrusted-content notices, and sanitized error codes.
- Add server-side scoped local MCP token verification (`src/server/auth/mcpTokens.ts`) loaded from owner-only local configuration (`<dataDir>/config.json` `mcpTokens` with `tokenSha256` or `token`, or `DAYSPLICE_MCP_TOKEN` + `DAYSPLICE_MCP_SCOPES` defaulting strictly to safe read-only scopes) and a local token generator CLI (`npm run mcp:token`).
- Add strictly authenticated read-only Fastify endpoints under `/api/v1/mcp/*` (`capabilities`, `devices`, `activity`, `timeline`, `projects`, `categories`, `rules`, `reports/summary`) that reuse the exact same ActivityWatch adapter, storage repository reads, timeline reconstruction, and report calculation helpers as the UI routes while enforcing server-side scopes, range/result bounds, and default redaction of titles, URLs, notes, and rule patterns (including matched-condition rule explanations).
- Block registered or `dsp_mcp_`-prefixed MCP tokens on non-MCP `/api/v1/*` routes and preserve rejection of all Bearer/MCP tokens on `/api/v1/session` and `/api/v1/edits/*` mutation routes.
- Add the standalone local stdio MCP server (`src/mcp/`, compiled via `tsconfig.mcp.json` to `dist/mcp/`, runnable via `npm run mcp`) using `@modelcontextprotocol/sdk` over stdio, calling Fastify exclusively through a strict loopback allowlisted HTTP client (`src/mcp/apiClient.ts`) with clear offline errors and hosted-model forwarding warnings.
- Enforce strict ESLint and TypeScript boundaries so `src/mcp/` can never import `node:sqlite`, SQLite drivers, Fastify, React, `src/server/`, or `src/client/`, and direct `fetch` in `src/mcp/` is restricted to `src/mcp/apiClient.ts`.
- Document stdio setup, token generation, tool schemas, capabilities, scopes, privacy warnings, and error handling in `docs/MCP.md`, `README.md`, `AGENTS.md`, and `.coderabbit.yaml`.

## Out of Scope

- MCP write proposals, dashboard UI approval workflows, edit auditing, and undo (deferred to #24).
- MCP rule-revision dry-run proposals and approval (deferred to #25).
- Remote/networked MCP transports (HTTP/SSE/WebSocket listeners); MCP remains strictly local stdio talking to loopback Fastify.
