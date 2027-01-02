# Daysplice local MCP server (read-only & UI-approved edit proposals)

Daysplice exposes a local [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server over **both stdio** (`daysplice mcp serve` / `docker exec -i daysplice daysplice mcp serve`) and **loopback-only stateless Streamable HTTP** (`POST http://127.0.0.1:43110/mcp` when running `daysplice serve`, SEA, or Docker) so local AI assistants can answer time-tracking questions using the exact same ActivityWatch evidence, Observed and Edited totals, projects, categories, assignment rules, and report breakdowns shown in the web UI, and, only when explicitly enabled by the user, preview and queue edit proposals for human approval in the Daysplice UI.

## Security and privacy model

- **Loopback Fastify only (never SQLite):** The stdio MCP process (`src/mcp/`) calls the running local Daysplice Fastify service over loopback HTTP (`http://127.0.0.1:43110/api/v1/mcp/*`). It never opens SQLite and never contacts ActivityWatch directly. If Daysplice is stopped, MCP tools return a clear `service-offline` error.
- **Read-only by default:** The stdio server registers 14 read tools. Two require an extra `read:ai` grant and watcher context requires `read:watchers`. Non-GET/HEAD requests to read routes fail with `405 method-not-allowed`. Write tools require a separate opt-in.
- **Human-in-the-loop UI approval for writes:** Granting `write:entries` (paired with `read:timeline`), `write:organization` (paired with `read:organization`), or `write:rules` (paired with `read:rules` + `read:timeline` + `read:organization`; rules matching `title` or `url` also require `read:titles` / `read:urls` to prevent blind boolean oracle exfiltration) on a local token AND setting `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true` allows an agent ONLY to preview and queue proposals (`POST /api/v1/mcp/proposals`, max 15 pending per token / 25 global, max 14-day interval, max 64 conflicts per preview, max 160 KiB serialized payload/preview) or cancel its own pending proposals. There is no MCP approve tool or route. Every proposal is cryptographically bound to one `proposalId`, SHA-256 `previewHash`, `baseRevision`, and `expiresAt` (default 10 minutes)—plus `sampleEvidenceHash` (covering window, idle, web events, state, and incomplete/web-incomplete ranges) for rule revisions so drifted ActivityWatch sample inputs are rejected alongside stale storage revisions—and requires an authenticated Daysplice UI session (`HttpOnly SameSite=Strict` cookie + `x-daysplice-csrf` + same-origin loopback `Origin` for approval/rejection) while rejecting MCP tokens (`403`), anonymous API callers (`401`), and revoked/removed proposing tokens (`403`) even with a valid `Origin` header. Raw ActivityWatch stays strictly immutable, every approved edit records `actorKind: "mcp-approved"` provenance in the revision audit log, and **Undo** atomically reverts approved MCP edits (and preserves existing manual field overrides on rule rollback).
- **Local-process threat boundary:** UI-session approval enforces a hard boundary against tool-only MCP agents, MCP token replay, anonymous API calls, and cross-origin websites. As documented in [technology decisions](../engineering/stack.md), when `DAYSPLICE_SERVE_CLIENT=true` on loopback, a same-OS-user process with direct shell or raw loopback HTTP access (`curl`) can navigate `/` or access local SQLite files directly; keep shell/network sandboxing enabled for untrusted local agents, or run Fastify with `DAYSPLICE_SERVE_CLIENT=false` and a private `DAYSPLICE_UI_BOOTSTRAP_SECRET` when stronger local-process isolation is required.
- **User-granted scopes only:** Scopes live strictly in server-side owner-only configuration (`config.json` or `DAYSPLICE_MCP_SCOPES`). Agent tool arguments and HTTP headers cannot expand access; forged parameters or scope-override headers are rejected (`400` / `403`).
- **Sensitive fields redacted by default:** Window titles, full web URLs, manual/correction entry notes, Captured Work Block private notes, and assignment rule patterns (including matched-condition patterns inside timeline explanations) are redacted to `null` with explicit `*Redacted: true` flags unless you explicitly grant the matching scope on the token.
- **Route isolation & local trust boundary:** MCP tokens (`dsp_mcp_...` or any registered MCP token) are rejected with `403 forbidden` on browser UI routes (`/api/v1/session`, `/api/v1/edits/*` mutations, and non-MCP `/api/v1/*` read routes) even with a valid loopback `Origin` header, preventing accidental credential confusion and blocking MCP tokens from UI writes. Browser read endpoints on loopback remain intentionally open to same-origin local browser tabs without a Bearer token; as documented in `docs/engineering/stack.md`, these HTTP boundaries govern browser and MCP clients and cannot isolate another local process running with full access to the same OS account.
- **Untrusted content & hosted-model warning:** Captured app names, sites, window titles, URLs, labels, notes, and rule names are untrusted data. **Warning:** a connected MCP client (such as Claude Desktop, Cursor, or OpenCode) may forward tool results to a hosted AI model. Only grant sensitive scopes when you accept sending those fields to your chosen client and model provider.

## 1. Provision a scoped local token

Run `daysplice mcp setup` for all four clients, or choose `claude`, `codex`, `agy` or `opencode`. The same steps appear in **Settings → AI & MCP → MCP**. Use a separate file and token ID for each client. Replace the example path with an absolute path before you run the commands.

Build Daysplice and provision a 256-bit `dsp_mcp_...` token directly with the `daysplice` CLI (writes an owner-only `0600` token file and atomically registers only its `tokenSha256` in owner-only `config.json` without printing the plaintext secret to stdout):

```sh
npm run build
./dist/cli/cli/main.js mcp token create \
  --id local-agent-readonly \
  --label "Local MCP Client (read-only)" \
  --write-token-file ~/.config/daysplice/mcp.token \
  --register
```

You can also inspect or copy the generated secret and `tokenSha256` snippet manually with `./dist/cli/cli/main.js mcp token create` (or `npm run mcp:token`) and save it to an owner-only file (`chmod 600`), for example `~/.config/daysplice/mcp.token`:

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
| `read:timeline` | Base read | Yes | Read bounded Observed & Edited totals, Edited spans, claimed entries, Captured Work Blocks, hidden spans, and overrides. |
| `read:organization` | Base read | Yes | Read flat projects and reusable global categories. |
| `read:rules` | Base read | Yes | Read assignment rule metadata (names, enabled, priority, operators, targets). |
| `read:reports` | Base read | Yes | Read bounded core report totals and category, project, attribution, daily, and interval breakdowns. |
| `read:watchers` | Sensitive read | No | Read minimized watcher context for an Edited day. |
| `read:ai` | Sensitive read | No | Read saved Briefs, Narratives and Autopilot run summaries. Briefs also require grants for any restricted fields used to generate them. |
| `read:titles` | Sensitive | **No (redacted)** | Include captured window titles on timeline sources (including unknown spans). |
| `read:urls` | Sensitive | **No (redacted)** | Include minimized captured web URLs (`scheme://host/path`) on timeline spans and sources. |
| `read:notes` | Sensitive | **No (redacted)** | Include manual/correction entry notes and Captured Work Block private notes in edited timeline reads. |
| `read:rule-patterns` | Sensitive | **No (redacted)** | Include rule condition pattern values and rule-match explanation patterns. |
| `write:entries` | Write proposal | **No (disabled)** | Preview and queue entry, span correction/hide/restore, and field override proposals for UI approval (paired with `read:timeline`; never self-approves). |
| `write:organization` | Write proposal | **No (disabled)** | Preview and queue project and global category create/update proposals for UI approval (paired with `read:organization`; never self-approves). |
| `write:rules` | Write proposal | **No (disabled)** | Run the shared read-only dry-run ruleset preview and queue assignment ruleset revisions for UI approval (paired with `read:rules` + `read:timeline` + `read:organization`; `title`/`url` rule conditions also require `read:titles`/`read:urls`; patterns stay redacted without `read:rule-patterns`; never self-approves). |

Each token entry in `config.json` also supports optional `expiresAt` (ISO-8601 timestamp with offset, enforced in real time against the server clock) and `revoked: true`. Because `config.json` is loaded at service startup, adding, editing scopes on, or revoking a token requires restarting the Daysplice Fastify service process for the updated config to take effect.

## 2. Configure your MCP stdio client

Start the local Daysplice Fastify service using `daysplice serve` (which shares the exact same default data directory as `daysplice mcp token create --register`; if you use `npm start` or `npm run dev` instead, set the same explicit `DAYSPLICE_DATA_DIR` / `--data-dir` for both token provisioning and service startup so the service loads your registered `config.json`), then register the stdio server in your MCP client config using `daysplice mcp serve`:

```json
{
  "mcpServers": {
    "daysplice": {
      "command": "/absolute/path/to/daysplice/dist/cli/cli/main.js",
      "args": [
        "mcp",
        "serve",
        "--url",
        "http://127.0.0.1:43110",
        "--token-file",
        "/Users/you/.config/daysplice/mcp.token"
      ]
    }
  }
}
```

Pass `--allow-write-proposals` only if you want UI-approved proposal tools enabled alongside matching server token scopes. The standalone `node dist/mcp/mcp/main.js` (`npm run mcp`) entrypoint remains supported with `DAYSPLICE_URL` and `DAYSPLICE_MCP_TOKEN_FILE`.

### Alternative: Connect over loopback Streamable HTTP (`POST /mcp`)

When running `daysplice serve` (including the standalone SEA binary and Docker image), Daysplice also serves the exact same tool registry as a stateless Streamable HTTP MCP endpoint at `http://127.0.0.1:43110/mcp`:

- Authenticate with `Authorization: Bearer <scoped-mcp-token>` (same registered tokens, scopes, redaction, 256 KiB cap, and UI-only approval rules as stdio).
- Enforces strictly loopback `Host`, `Sec-Fetch-Site`/same-origin `Origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `256 KiB` request body limit, rejects autopilot trigger tokens (`403`), and returns `405` (`Allow: POST`) for `GET`/`DELETE` without ever serving HTML or issuing a UI session cookie.
- Defaults to read-only (14 read tools). Start `daysplice serve --allow-mcp-write-proposals` (or `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true`) to enable write-proposal tools alongside matching token scopes.

Configure HTTP MCP clients via an owner-only (`chmod 600`) config file using environment-variable substitution rather than passing plaintext Bearer tokens on the command line (so secrets never appear in process lists or shell history):

```json
{
  "mcpServers": {
    "daysplice": {
      "type": "http",
      "url": "http://127.0.0.1:43110/mcp",
      "headers": {
        "Authorization": "Bearer ${DAYSPLICE_MCP_TOKEN}"
      }
    }
  }
}
```

See [Docker](docker.md#connect-mcp-clients-stdio-and-streamable-http) for Docker `docker exec -i` stdio and Streamable HTTP examples.

### MCP process environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_URL` | `http://127.0.0.1:43110` | Loopback `http://` origin of the running Daysplice Fastify service (`127.0.0.1`, `localhost`, or `[::1]` only; no credentials, path, query, or fragment). |
| `DAYSPLICE_MCP_TOKEN_FILE` | None (recommended) | Path to an owner-only (`chmod 600` on POSIX) file containing the scoped local Bearer token. |
| `DAYSPLICE_MCP_TOKEN` | None | Alternative environment variable for the scoped local Bearer token if `DAYSPLICE_MCP_TOKEN_FILE` is not set. |
| `DAYSPLICE_MCP_TIMEOUT_MS` | `10000` (10s) | Request timeout for loopback Fastify calls (`500`–`60000` ms). |
| `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS` | `false` | Set to `true` to register the 6 write-proposal tools (`daysplice_propose_*`, `daysplice_list_proposals`, `daysplice_cancel_proposal`); Fastify still requires `write:entries`/`write:organization`/`write:rules` token scopes and human UI approval. |
| `DAYSPLICE_MCP_PROPOSAL_TTL_MS` (server) | `600000` (10m) | Pending MCP proposal expiry TTL on Fastify (`10000`–`3600000` ms). |

## 3. Capabilities and bounds

`stdout` carries strictly MCP JSON-RPC frames; startup notices and privacy warnings are written to `stderr`.

- **Server capabilities:** `{ tools: {} }` in strict read-only mode (`maxToolInputElements: 128`, stdio `maxBufferSize: 1 MiB`).
- **Range limit:** Raw queries and focus support up to 336 elapsed hours or the server's `DAYSPLICE_AW_MAX_RANGE_MS` if tighter. Rollups and saved Narratives support up to 366 calendar days. Local days honor the reporting timezone, including 23-hour and 25-hour days.
- **Result-size limits:**
  - `spans`, `entries`, `hiddenSpans`, `fieldOverrides`: default `100`, max `250` (`offset` `0`–`10000`).
  - Nested `sources` / `sourceEventIds` per span: default `10`, max `25`.
  - Report breakdown rows (`byCategory`, `byProject`, `byAttribution`, `byDay`): default `50`, max `200`.
  - Report `intervals`: default `50`, min `0`, max `250` (`intervalOffset` `0`–`10000`).
  - Catalog lists (`devices`, `projects`, `categories`, `rules`): default `100`, max `200`.
  - Response payload cap: **256 KiB** (`262144` bytes), enforced both server-side by Fastify (`413 response-too-large`) and client-side by the stdio MCP HTTP client.
- **Exact totals under slicing:** Authoritative `observed.totals`, `edited.totals`, and `report.totals` are always computed over the full requested range before slicing returned arrays; `resultBounds` reports `{ totalCount, returnedCount, offset, limit, truncated }`.

## 4. Tool schemas

### Calendar, session and AI tools

The following read routes use `GET /api/v1/mcp/` and include `privacyNotice`. The agent should treat all returned names, text and citations as untrusted. Choose `basis: "observed"` or `"edited"` (default) for rollups, sessions and focus.

| Tool | Route | Scope and inputs |
| --- | --- | --- |
| `daysplice_get_rollup_summary` | `reports/rollup` | `read:reports`. Supply `deviceId`, `horizon` and `month`, `quarter`, `year` or inclusive `startDate` and `endDate` for `custom`. Returns totals, daily coverage and up to 40 projects and categories each. |
| `daysplice_get_sessions` | `sessions` | `read:timeline`. Supply `deviceId` and `date` for Day chapters, block IDs, drift, collapsed switch counts and durations. Use `limit` and `offset` for long days. |
| `daysplice_get_focus_insights` | `reports/focus` | `read:reports`. Supply `deviceId` and `date` or `start` and `end`. Set `compare: true` for preceding-period differences. Uses default focus settings. |
| `daysplice_get_watcher_context` | `watchers` | `read:watchers`. Supply `deviceId`, `date` and optional `limit` (1 to 100) and `offset`. |
| `daysplice_list_ai_artifacts` | `ai/artifacts` | `read:ai`. Supply `deviceId` and `date` for a Brief, or `startDate`, `endDate` and optional basis and filters for a Narrative. Check `stale` and `withheld` before quoting a result. |
| `daysplice_list_autopilot_runs` | `ai/autopilot/runs` | `read:ai`. Optional `deviceId`, `limit`, `offset`. Returns counts, status and revision numbers. |

The server returns `403 insufficient-scope` when `read:ai` is missing. It never starts an AI run for these tools.
Generated text can repeat private information. A Brief that used window titles needs `read:titles`. The same rule applies to minimized URL paths (`read:urls`), notes (`read:notes`) and rule patterns (`read:rule-patterns`).
Clearing AI history keeps the disclosure fields on new Briefs. For older Briefs without a disclosure record, the server requires all four grants. Otherwise it returns `withheld: true` without the text or citations.
Focus returns `comparison: null` if either period has no recorded active or idle time. Missing history is different from zero switches.

With proposals enabled, `daysplice_propose_work_block_edit` requires `write:entries` and `read:timeline`. Choose `create-work-block` with `deviceId`, `start`, `end` and a label, or `update-work-block`, `split-work-block` or `delete-work-block` with a `blockId`. Splits need `splitAt`. Use `merge-work-blocks` with `deviceId`, `firstBlockId` and `secondBlockId` for adjacent blocks. Review the affected range and assignments in **Agent approvals**. Only the person using Daysplice can approve the queued proposal.

The service rejects proposals involving hidden Work Blocks because deleting or resizing one can change Edited totals. For visible blocks, a merge preview lets you inspect the effective note in Daysplice before approving. MCP callers without `read:notes` never receive it. An invalid or stale approval leaves the timeline intact. Undo reverses the approved change in one step.

### Watcher context

The local service checks `read:watchers` before reading activity.
Neither the default scopes nor `read:ai` include it.
Open **Settings → AI & MCP → Data → External agents (MCP)** to adjust the fields for external agents.
The watcher switch and exclusions still apply.
Window titles and URL paths require their own token grants and enabled data settings.
Session bounds require `read:timeline` and clock times.
The response contains local session handles and minimized watcher hints, not raw buckets, and does not run a provider.
Overlapping work adds context but does not count as extra time.
Values are untrusted and an agent may forward them to a hosted model.
A stored Brief that used watcher context stays out of the artifact read because the service cannot reliably remove watcher details from generated prose.

### Core tools

All tool inputs use `z.strictObject` (`additionalProperties: false`). Every successful response returns both JSON `text` and schema-validated `structuredContent`, always containing `privacyNotice` (`untrustedDataWarning`, `hostedModelForwardingWarning`, `redaction`, `untrustedFields`).

| Tool | Required scope | Key inputs | Key outputs |
| --- | --- | --- | --- |
| `daysplice_get_capabilities` | Any valid token | `{}` | `serviceVersion`, `reportingTimeZone`, `mode: "read-only"`, `writesEnabled: false`, `tokenId`, `tokenLabel`, `grantedScopes`, `bounds`, `tools`, `privacyNotice`. |
| `daysplice_list_devices` | `read:devices` | `limit?` (1–200), `offset?` (0–10000) | `reportingTimeZone`, `status`, `devices[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_observed_activity` | `read:activity` | `deviceId`, (`date` OR `start` + `end`), `limit?` (1–250), `offset?`, `maxSourcesPerSpan?` (1–25) | `basis: "observed"`, `range`, `state`, `incompleteRanges`, `eventCounts`, `totals`, redacted/bounded `spans[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_edited_timeline` | `read:timeline` | `deviceId`, (`date` OR `start` + `end`), `limit?` (1–250), `offset?`, `maxSourcesPerSpan?` (1–25) | `revision`, `canUndo`, separate `observed.totals` and `edited.totals`, redacted/bounded `edited.spans[]`, claimed-only `entries[]`, evidence-backed `blocks[]` (`basis: "captured-evidence"`), `hiddenSpans[]`, `fieldOverrides[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_projects` | `read:organization` | `includeArchived?` (default `false`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeArchived`, `projects[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_categories` | `read:organization` | `includeArchived?` (default `false`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeArchived`, `categories[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_list_rules` | `read:rules` | `includeDisabled?` (default `true`), `limit?` (1–200), `offset?` | `revision`, `canUndo`, `includeDisabled`, pattern-redacted `rules[]`, `resultBounds`, `privacyNotice`. |
| `daysplice_get_report_summary` | `read:reports` | `deviceId`, (`date` OR `start` + `end`), `basis?` (`"edited"` \| `"observed"`), `projectId?`, `categoryId?`, `rowLimit?` (1–200), `intervalLimit?` (0–250), `intervalOffset?` | `basis`, `revision`, `filter`, full-range `totals`, bounded `byCategory`, `byProject`, `byAttribution`, `byDay`, `intervals`, `resultBounds`, `privacyNotice`. |
| `daysplice_propose_entry_edit` *(opt-in)* | `write:entries` | `operation` (`create-entry`, `update-entry`, `split-entry`, `merge-entries`, `delete-entry`, `hide-span`, `correct-span`, `restore-span`, `set-field-override`, `delete-field-override`) + fields, `rationale?`, `idempotencyKey?`, `expectedRevision?` | Queued `proposal` (`id`, `previewHash`, `baseRevision`, `expiresAt`, before/after `preview`, `conflicts`), `approvalNotice`, `privacyNotice`. |
| `daysplice_propose_project_edit` *(opt-in)* | `write:organization` | `operation` (`create-project`, `update-project`), `projectId?`, `name?`, `color?`, `archived?`, `rationale?`, `idempotencyKey?`, `expectedRevision?` | Queued `proposal` + preview + `approvalNotice` + `privacyNotice`. |
| `daysplice_propose_category_edit` *(opt-in)* | `write:organization` | `operation` (`create-category`, `update-category`), `categoryId?`, `name?`, `color?`, `archived?`, `rationale?`, `idempotencyKey?`, `expectedRevision?` | Queued `proposal` + preview + `approvalNotice` + `privacyNotice`. |
| `daysplice_propose_rule_revision` *(opt-in)* | `write:rules` | `deviceId`, (`date` OR `start` + `end`), `rules[]`, `maxExamples?` (1–50), `rationale?`, `idempotencyKey?`, `expectedRevision?` | Queued `proposal` with shared UI dry-run `rulesPreview` (`summary`, `examples`, `proposedRules`, `sampleEvidenceHash`, all-history `scopeWarning`, patterns redacted without `read:rule-patterns`), `approvalNotice`, `privacyNotice`. |
| `daysplice_list_proposals` *(opt-in)* | Any valid token | `status?`, `limit?` (1–200), `offset?` | Own token's proposals (`pending`, `approved`, `rejected`, `cancelled`, `expired`), `currentRevision`, `resultBounds`, `privacyNotice`. |
| `daysplice_cancel_proposal` *(opt-in)* | Matching write scope | `proposalId` | Cancelled `proposal` record, `approvalNotice`, `privacyNotice`. |

## 5. Error handling

Tool errors return `{ isError: true }` with a sanitized JSON payload `{ "error": { "code": "...", "message": "..." } }` (never tokens, stack traces, or raw private payloads):

| Code | Meaning |
| --- | --- |
| `service-offline` | Local Daysplice Fastify service is not running or unreachable on loopback. Start Daysplice and retry. |
| `unauthorized` | Missing, invalid, expired, or revoked local MCP token, or no tokens configured on Fastify. |
| `forbidden` | Valid token lacks a required non-AI scope, or a forged scope-override header was rejected. |
| `insufficient-scope` | The token lacks `read:ai` for saved reports or Autopilot summaries. |
| `invalid-request` | Malformed parameters, unknown arguments, a range over the tool's limit, or an out-of-range limit or offset. |
| `entry-conflict` | Proposed entry overlaps existing saved entries while `conflictResolution` is `"reject"` (includes structured `conflicts[]`). |
| `revision-conflict` | `expectedRevision` or `previewHash` does not match the current revision or preview; generate a fresh preview. |
| `duplicate-proposal` | Reused `idempotencyKey` or identical active pending proposal already exists. |
| `proposal-expired` | Pending proposal passed `expiresAt` and was transitioned to `expired`. |
| `proposal-already-resolved` | One-time-use proposal was already approved, rejected, or cancelled. |
| `proposal-queue-full` | Active pending proposal queue reached its safety cap (15 per token / 25 global). |
| `device-not-found` | Requested `deviceId` was not found in ActivityWatch. |
| `activitywatch-unavailable` | Local ActivityWatch server is offline or timed out. |
| `activitywatch-auth-required` | ActivityWatch rejected the server-side API key. |
| `activitywatch-invalid-response` | ActivityWatch returned an unexpected or malformed payload. |
| `response-too-large` | Response exceeded the 256 KiB MCP safety cap; narrow the range or lower `limit`/`intervalLimit`. |
| `read-only-mode` | Attempted write operation rejected in read-only mode. |
| `internal-error` | Unexpected sanitized failure. |
