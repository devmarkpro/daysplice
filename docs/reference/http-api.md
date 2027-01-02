# HTTP API

The web UI, the CLI and the MCP server all talk to one local Fastify service under `/api/v1`.
This page lists the routes so a contributor or an alternative runtime can find the contract behind a screen.
The request and response shapes live in `src/contracts/`, with an invented example of each in `fixtures/contracts/`.

Every route listens on loopback only and checks the `Host` and `Origin` headers.
The service never proxies arbitrary ActivityWatch paths and never writes to ActivityWatch.

## Access levels

| Access | Who can call it | How |
| --- | --- | --- |
| Loopback | Any local caller | No credentials. Reads only. |
| UI session | The Daysplice web UI | The `HttpOnly` session cookie from `POST /api/v1/session`. A change also needs the `x-daysplice-csrf` header and a same-origin `Origin`. MCP tokens get `403`. |
| MCP token | A local MCP client | `Authorization: Bearer <token>` with the scopes granted in `config.json`. See [MCP](mcp.md). |

## Routes

| Route | Access | Purpose |
| --- | --- | --- |
| `GET /api/v1/health` | Loopback | Service version and status. Never contacts ActivityWatch. |
| `GET /api/v1/devices` | Loopback | Devices discovered from ActivityWatch buckets. |
| `GET /api/v1/activity` | Loopback | Bounded raw activity for one device (`deviceId`, `start`, `end`). |
| `GET /api/v1/timeline` | Loopback | The Observed timeline for one device (`date`, or `start` and `end`). |
| `GET /api/v1/reports/summary` | Loopback | Totals, breakdowns and drill-down intervals for up to 14 days. |
| `GET /api/v1/reports/rollup` | Loopback | Aggregates for a `month`, `quarter`, `year` or `custom` range of up to 366 days. |
| `GET /api/v1/icons/site/:domain`, `GET /api/v1/icons/app/:appKey` | Loopback | A cached or freshly fetched icon. |
| `GET`, `POST /api/v1/session` | Loopback | Read or start a UI session. |
| `GET /api/v1/watcher-evidence` | UI session | What each watcher recorded for one interval, on demand. |
| `GET`, `PATCH /api/v1/settings` | UI session | Runtime preferences such as icons and review. |
| `/api/v1/icons/cache`, `/api/v1/icons/cache/refresh` | UI session | Icon cache status, refresh and clear. |
| `/api/v1/edits/*` | UI session | The Edited timeline, entries, corrections, hides, Work Blocks, overrides, organization, rules, revisions, undo, and approval of agent proposals. |
| `/api/v1/ai/*` | UI session | AI providers, data policy, packet preview, Daily Brief, session titles, assignment suggestions, catalog names, reviewed first-week batches, local correction previews, Narrative reviews, Autopilot and run history. [AI](ai.md) describes each flow. |
| `POST /api/v1/ai/push` | UI session | Request the public key, enroll a browser, check its status or remove it. Requires CSRF and rejects all bearer tokens. |
| `/api/v1/mcp/*` | MCP token | The bounded, redacted reads and proposals behind the MCP tools. |
| `POST /mcp` | MCP token | The Streamable HTTP MCP endpoint started by `daysplice serve`. |

Report summaries accept an optional `x-daysplice-hidden-coverage: 1` header.
With it, the response also lists the dates, bounds and durations of hidden intervals that a manual entry divides.
Without it, the response keeps its original shape.

[Configuration](configuration.md) lists the limits behind these routes, such as the longest activity range and the rollup cache.
