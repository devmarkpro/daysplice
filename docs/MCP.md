# Daysplice local MCP server (read-only)

Daysplice ships a standalone local [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server over **stdio** so a local AI assistant can answer time-tracking questions using the exact same ActivityWatch evidence, Observed and Edited totals, projects, categories, assignment rules, and report breakdowns shown in the web UI.

## Security and privacy model

- **Loopback Fastify only (never SQLite):** The stdio MCP process (`src/mcp/`) calls the running local Daysplice Fastify service over loopback HTTP (`http://127.0.0.1:43110/api/v1/mcp/*`). It never opens SQLite and never contacts ActivityWatch directly. If Daysplice is stopped, MCP tools return a clear `service-offline` error.
- **Read-only by default:** All 8 registered tools are read-only (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`). Non-GET/HEAD requests to `/api/v1/mcp/*` fail with `405 method-not-allowed`, and unknown write tool calls return an MCP error without changing saved data.
- **User-granted scopes only:** Scopes live strictly in server-side owner-only configuration (`config.json` or `DAYSPLICE_MCP_SCOPES`). Agent tool arguments and HTTP headers cannot expand access; forged parameters or scope-override headers are rejected (`400` / `403`).
- **Sensitive fields redacted by default:** Window titles, full web URLs, manual/correction entry notes, and assignment rule patterns (including matched-condition patterns inside timeline explanations) are redacted to `null` with explicit `*Redacted: true` flags unless you explicitly grant the matching scope on the token.
- **Route isolation & local trust boundary:** MCP tokens (`dsp_mcp_...` or any registered MCP token) are rejected with `403 forbidden` on browser UI routes (`/api/v1/session`, `/api/v1/edits/*` mutations, and non-MCP `/api/v1/*` read routes) even with a valid loopback `Origin` header, preventing accidental credential confusion and blocking MCP tokens from UI writes. Browser read endpoints on loopback remain intentionally open to same-origin local browser tabs without a Bearer token; as documented in `docs/STACK.md`, these HTTP boundaries govern browser and MCP clients and cannot isolate another local process running with full access to the same OS account.
- **Untrusted content & hosted-model warning:** Captured app names, sites, window titles, URLs, labels, notes, and rule names are untrusted data. **Warning:** a connected MCP client (such as Claude Desktop, Cursor, or OpenCode) may forward tool results to a hosted AI model. Only grant sensitive scopes when you accept sending those fields to your chosen client and model provider.

## 1. Provision a scoped local token

Build Daysplice and generate a 256-bit `dsp_mcp_...` token with its SHA-256 digest:

```sh
npm run build
npm run mcp:token
```

Save the printed secret token to an owner-only file (`chmod 600`), for example `~/.config/daysplice/mcp.token`:

```sh
mkdir -p ~/.config/daysplice && chmod 700 ~/.config/daysplice
printf '%s\n' 'dsp_mcp_...' > ~/.config/daysplice/mcp.token
chmod 600 ~/.config/daysplice/mcp.token
```

Add the printed `tokenSha256` entry to your owner-only Daysplice `config.json` (`<dataDir>/config.json` or `DAYSPLICE_CONFIG_PATH`, `chmod 600`):

```json
{
  "reportingTimeZone": "America/New_York",
  "mcpTokens": [
    {
      "id": "local-agent-readonly",
      "label": "Local MCP Client (read-only)",
      "tokenSha256": "<64-hex-sha256>",
      "scopes": [
        "read:devices",
        "read:activity",
        "read:timeline",
        "read:organization",
        "read:rules",
        "read:reports"
      ]
    }
  ]
}
```

> Quick local alternative: you can set `DAYSPLICE_MCP_TOKEN` on the Fastify service (with optional `DAYSPLICE_MCP_SCOPES`, which defaults strictly to the 6 safe base read scopes above). Never pass tokens via `--token` CLI flags; `src/mcp/main.ts` rejects CLI token flags so secrets never appear in process lists.

### Available scopes

| Scope | Category | Included by default? | What it allows |
| --- | --- | --- | --- |
| `read:devices` | Base read | Yes | List discovered ActivityWatch devices and watcher status. |
| `read:activity` | Base read | Yes | Read bounded canonical Observed spans, totals, and source evidence. |
| `read:timeline` | Base read | Yes | Read bounded Observed & Edited totals, Edited spans, entries, hidden spans, and overrides. |
| `read:organization` | Base read | Yes | Read flat projects and reusable global categories. |
| `read:rules` | Base read | Yes | Read assignment rule metadata (names, enabled, priority, operators, targets). |
| `read:reports` | Base read | Yes | Read bounded core report totals and category, project, attribution, daily, and interval breakdowns. |
| `read:titles` | Sensitive | **No (redacted)** | Include captured window titles on timeline sources (including unknown spans). |
| `read:urls` | Sensitive | **No (redacted)** | Include minimized captured web URLs (`scheme://host/path`) on timeline spans and sources. |
| `read:notes` | Sensitive | **No (redacted)** | Include manual and correction entry notes in edited timeline reads. |
| `read:rule-patterns` | Sensitive | **No (redacted)** | Include rule condition pattern values and rule-match explanation patterns. |

Each token entry in `config.json` also supports optional `expiresAt` (ISO-8601 timestamp with offset, enforced in real time against the server clock) and `revoked: true`. Because `config.json` is loaded at service startup, adding, editing scopes on, or revoking a token requires restarting the Daysplice Fastify service process for the updated config to take effect.

## 2. Configure your MCP stdio client

Start the local Daysplice Fastify service (`npm start` or `npm run dev`), then register the stdio server in your MCP client config:

```json
{
  "mcpServers": {
    "daysplice": {
      "command": "node",
      "args": ["/absolute/path/to/daysplice/dist/mcp/mcp/main.js"],
      "env": {
        "DAYSPLICE_URL": "http://127.0.0.1:43110",
        "DAYSPLICE_MCP_TOKEN_FILE": "/Users/you/.config/daysplice/mcp.token"
      }
    }
  }
}
```

### MCP process environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_URL` | `http://127.0.0.1:43110` | Loopback `http://` origin of the running Daysplice Fastify service (`127.0.0.1`, `localhost`, or `[::1]` only; no credentials, path, query, or fragment). |
| `DAYSPLICE_MCP_TOKEN_FILE` | None (recommended) | Path to an owner-only (`chmod 600` on POSIX) file containing the scoped local Bearer token. |
| `DAYSPLICE_MCP_TOKEN` | None | Alternative environment variable for the scoped local Bearer token if `DAYSPLICE_MCP_TOKEN_FILE` is not set. |
| `DAYSPLICE_MCP_TIMEOUT_MS` | `10000` (10s) | Request timeout for loopback Fastify calls (`500`–`60000` ms). |

## 3. Capabilities and bounds

`stdout` carries strictly MCP JSON-RPC frames; startup notices and privacy warnings are written to `stderr`.

- **Server capabilities:** `{ tools: {} }` in strict read-only mode (`maxToolInputElements: 128`, stdio `maxBufferSize: 1 MiB`).
- **Range limit:** Maximum **14 days (336 elapsed hours)** per query (or the server's `DAYSPLICE_AW_MAX_RANGE_MS` if tighter). Local calendar-day queries (`date: "YYYY-MM-DD"`) honor 23-hour and 25-hour DST days in `reportingTimeZone`.
- **Result-size limits:**
  - `spans`, `entries`, `hiddenSpans`, `fieldOverrides`: default `100`, max `250` (`offset` `0`–`10000`).
  - Nested `sources` / `sourceEventIds` per span: default `10`, max `25`.
  - Report breakdown rows (`byCategory`, `byProject`, `byAttribution`, `byDay`): default `50`, max `200`.
  - Report `intervals`: default `50`, min `0`, max `250` (`intervalOffset` `0`–`10000`).
  - Catalog lists (`devices`, `projects`, `categories`, `rules`): default `100`, max `200`.
  - Response payload cap: **256 KiB** (`262144` bytes), enforced both server-side by Fastify (`413 response-too-large`) and client-side by the stdio MCP HTTP client.
- **Exact totals under slicing:** Authoritative `observed.totals`, `edited.totals`, and `report.totals` are always computed over the full requested range before slicing returned arrays; `resultBounds` reports `{ totalCount, returnedCount, offset, limit, truncated }`.

## 4. Tool schemas

All tool inputs use `z.strictObject` (`additionalProperties: false`). Every successful response returns both JSON `text` and schema-validated `structuredContent`, always containing `privacyNotice` (`untrustedDataWarning`, `hostedModelForwardingWarning`, `redaction`, `untrustedFields`).

| Tool | Required scope | Key inputs | Key outputs |
| --- | --- | --- | --- |
| `daysplice_get_capabilities` | Any valid token | `{}` | `serviceVersion`, `reportingTimeZone`, `mode: "read-only"`, `writesEnabled: false`, `tokenId`, `tokenLabel`, `grantedScopes`, `bounds`, `tools`, `privacyNotice`. |
| `daysplice_list_devices` | `read:devices` | `limit?` (1–200), `offset?` (0–10000) | `reportingTimeZone`, `status`, `devices[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_observed_activity` | `read:activity` | `deviceId`, (`date` OR `start` + `end`), `limit?` (1–250), `offset?`, `maxSourcesPerSpan?` (1–25) | `basis: "observed"`, `range`, `state`, `incompleteRanges`, `eventCounts`, `totals`, redacted/bounded `spans[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_edited_timeline` | `read:timeline` | `deviceId`, (`date` OR `start` + `end`), `limit?` (1–250), `offset?`, `maxSourcesPerSpan?` (1–25) | `revision`, `canUndo`, separate `observed.totals` and `edited.totals`, redacted/bounded `edited.spans[]`, `entries[]`, `hiddenSpans[]`, `fieldOverrides[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_projects` | `read:organization` | `includeArchived?` (default `false`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeArchived`, `projects[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_categories` | `read:organization` | `includeArchived?` (default `false`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeArchived`, `categories[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_rules` | `read:rules` | `includeDisabled?` (default `true`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeDisabled`, pattern-redacted `rules[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_report_summary` | `read:reports` | `deviceId`, (`date` OR `start` + `end`), `basis?` (`"edited"` \| `"observed"`), `projectId?`, `categoryId?`, `rowLimit?` (1–200), `intervalLimit?` (0–250), `intervalOffset?` | `basis`, `revision`, `filter`, full-range `totals`, bounded `byCategory`, `byProject`, `byAttribution`, `byDay`, `intervals`, `resultBounds`, `privacyNotice`. |

## 5. Error handling

Tool errors return `{ isError: true }` with a sanitized JSON payload `{ "error": { "code": "...", "message": "..." } }` (never tokens, stack traces, or raw private payloads):

| Code | Meaning |
| --- | --- |
| `service-offline` | Local Daysplice Fastify service is not running or unreachable on loopback. Start Daysplice and retry. |
| `unauthorized` | Missing, invalid, expired, or revoked local MCP token, or no tokens configured on Fastify. |
| `forbidden` | Valid token lacks the required scope, or a forged scope-override header was rejected. |
| `invalid-request` | Malformed parameters, unknown/forged tool argument, range > 14 days (336 hours), or out-of-range limit/offset. |
| `device-not-found` | Requested `deviceId` was not found in ActivityWatch. |
| `activitywatch-unavailable` | Local ActivityWatch server is offline or timed out. |
| `activitywatch-auth-required` | ActivityWatch rejected the server-side API key. |
| `activitywatch-invalid-response` | ActivityWatch returned an unexpected or malformed payload. |
| `response-too-large` | Response exceeded the 256 KiB MCP safety cap; narrow the range or lower `limit`/`intervalLimit`. |
| `read-only-mode` | Attempted write operation rejected in read-only mode. |
| `internal-error` | Unexpected sanitized failure. |
