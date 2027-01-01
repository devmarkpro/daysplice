# mcp-streamable-http Specification

## Purpose

Expose Daysplice's scoped local MCP server over loopback-only stateless Streamable HTTP (`POST /mcp`) alongside stdio (`daysplice mcp serve`) while preserving strict layer isolation, default redaction, read-only defaults, and human-in-the-loop UI approval for write proposals.

## Requirements

### Requirement: Loopback-only stateless Streamable HTTP MCP endpoint (`/mcp`)
`daysplice serve` SHALL expose a stateless Streamable HTTP MCP endpoint at `POST /mcp` wired through `src/mcp/http.ts` and `CreateAppOptions.mcpHttpHandler` while preserving `src/server/` and `src/mcp/` layer boundaries, defaulting to read-only mode, and allowing write proposals only when `--allow-mcp-write-proposals` or `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true` is enabled alongside matching server token scopes and UI approval.

#### Scenario: Connecting a real Streamable HTTP MCP client for read tools and opt-in proposals
- **WHEN** an MCP client connects via `StreamableHTTPClientTransport` to `http://127.0.0.1:<port>/mcp` with a valid scoped Bearer token in read-only mode or with write proposals enabled
- **THEN** `POST /mcp` lists and executes the exact same 13 read-only tools (or write-proposal tools when opted in) with identical server-side scope enforcement, default redaction, 256 KiB payload bounds, and human-in-the-loop UI approval + Undo behavior as stdio MCP

### Requirement: Streamable HTTP MCP authentication, header, and route-isolation guards
The `/mcp` endpoint SHALL enforce strict loopback `Host`, `Sec-Fetch-Site` and same-origin loopback `Origin` checks, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, a `256 KiB` request body cap, scoped Bearer MCP token authentication (`401`/`403`), autopilot-token rejection (`403`), and `405` (`Allow: POST`) on non-`POST` methods without falling through to SPA HTML or issuing UI session cookies.

#### Scenario: Rejecting unauthenticated, cross-origin, non-loopback, autopilot-token, and non-POST requests on `/mcp`
- **WHEN** `/mcp` receives an unauthenticated or revoked Bearer token, a forged scope header, an autopilot trigger token, a cross-origin `Origin` or cross-site `Sec-Fetch-Site` header, a non-loopback `Host` header, or a `GET` / `DELETE` request
- **THEN** missing/invalid/revoked/expired tokens receive `401` with `WWW-Authenticate: Bearer`, cross-origin/cross-site/non-loopback/forged-scope/autopilot-token requests receive `403`, and `GET /mcp` or `DELETE /mcp` return `405` with `Allow: POST` without returning HTML or setting a `daysplice_ui_session` cookie
