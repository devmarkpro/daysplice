# Configuration reference

Daysplice reads its configuration from four places, in this order of priority:

1. Command-line flags, such as `daysplice serve --port`.
   See the [CLI reference](cli.md).
2. Environment variables.
3. An optional owner-only `config.json` file.
4. Built-in defaults.

Every value below is server-side.
Browser requests can never supply a host, a data directory, a key or a token.

## Data directory

Daysplice keeps its SQLite database, icon cache and optional `config.json` in one directory.

| Situation | Default directory |
| --- | --- |
| Source checkout (`npm run dev`, `npm start`) | `./data` next to `package.json` |
| Installed `daysplice` CLI or standalone executable | macOS: `~/Library/Application Support/Daysplice`<br>Linux: `$XDG_DATA_HOME/daysplice` or `~/.local/share/daysplice`<br>Windows: `%APPDATA%\Daysplice` |
| Docker image | `/data`, mounted as a volume |

Set `DAYSPLICE_DATA_DIR` to move it.
On POSIX the directory is created `0700` and the database is written `0600`.

Starting Web Push setup creates an owner-only `web-push.json` here (`0600` on POSIX).
It holds the local VAPID key pair, up to 16 browser subscriptions, their alert choices and delivery progress.
Treat it as private, including in backups.
Removing a browser deletes its record but keeps the signing keys for other browsers.

## `config.json`

`config.json` holds anything you do not want in a shell profile: the reporting timezone, the ActivityWatch API key and MCP tokens.
It must be readable only by its owner (`0600` on POSIX).
Daysplice refuses a file with looser permissions.

Inspect and change the non-secret values through the CLI, which validates and writes atomically:

```sh
daysplice config show
daysplice config get icons.fetchOnline
daysplice config set review.foldGapsUnderSeconds 5
daysplice config unset review.foldGapsUnderSeconds
```

Editable keys:

| Key | Values | Effect |
| --- | --- | --- |
| `reportingTimeZone` | IANA name, e.g. `Europe/Amsterdam` | The zone used for every day and week boundary. Restart required. |
| `activityWatchUrl` | Loopback `http:` or `https:` URL | Where the service finds ActivityWatch. Restart required. |
| `icons.enabled` | `true` / `false` | Show app and site icons at all. |
| `icons.fetchOnline` | `true` / `false` | Allow the bounded outbound fetch for icons you do not have cached. |
| `icons.source` | `auto` / `duckduckgo` / `google` | Which provider a new site icon comes from. `auto` is the default. |
| `review.foldGapsUnderSeconds` | `0` to `60` seconds, default `1` | Short Unknown gaps at or below this length are folded into their neighbours instead of splitting an interval. |

Values that are not on this list need `config.json` edited by hand or an environment variable.
Secrets are never printed by `config show`.

## Environment variables

### Service

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_HOST` | `127.0.0.1` | Bind host. Accepts `127.0.0.1`, `localhost` or `::1`. A wildcard address is rejected unless `DAYSPLICE_CONTAINER_MODE=true`. |
| `DAYSPLICE_CONTAINER_MODE` | `false` | Explicit container opt-in. Allows a wildcard bind and the ActivityWatch host-gateway aliases, while HTTP `Host` and `Origin` checks stay strictly loopback. Set in the Docker image. |
| `DAYSPLICE_PORT` | `43110` | Service port. `0` selects an ephemeral port. `npm run dev` requires `1`–`65535`. |
| `DAYSPLICE_CLIENT_PORT` | `5173` | Vite dev server port. |
| `DAYSPLICE_DATA_DIR` | See [data directory](#data-directory) | Local data directory, also searched for `config.json`. |
| `DAYSPLICE_CONFIG_PATH` | `<dataDir>/config.json` if present | Explicit path to the owner-only config file. |
| `DAYSPLICE_CLIENT_DIST_DIR` | `./dist/client` | Built client directory served in single-process mode. |
| `DAYSPLICE_SERVE_CLIENT` | `true` | Set to `false` to run the API without serving the web UI. |
| `DAYSPLICE_TIMEZONE` | Machine timezone | Reporting timezone, as an IANA name. |
| `DAYSPLICE_UI_BOOTSTRAP_SECRET` | Random per process | Shared secret for `POST /api/v1/session`. `npm run dev` generates one for the Vite proxy. Never logged. |
| `DAYSPLICE_LOG` | `false` | Fastify request logging, with headers, keys, queries, notes and payloads redacted. |
| `DAYSPLICE_ICONS_ENABLED` | `true` | Overrides `icons.enabled`. |
| `DAYSPLICE_ICONS_FETCH_ONLINE` | `true` | Overrides `icons.fetchOnline`. |
| `DAYSPLICE_ICONS_SOURCE` | `auto` | Overrides `icons.source`. |
| `DAYSPLICE_AUTOPILOT_TOKEN_FILE` | `<dataDir>/autopilot.token` | Trigger file used by `daysplice ai autopilot`. |

### ActivityWatch

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_AW_URL` | `http://127.0.0.1:5600` | ActivityWatch base URL. `http:` or `https:`, no credentials, query or fragment. |
| `DAYSPLICE_AW_API_KEY` | None | Server-side bearer key for ActivityWatch. Never logged and never returned to a client. |
| `DAYSPLICE_AW_BUCKETS_PATH` | `/api/0/buckets/` | Bucket discovery path. It is fixed and is not a general proxy. |
| `DAYSPLICE_AW_EVENTS_PATH_TEMPLATE` | `/api/0/buckets/{bucketId}/events` | Events path. `{bucketId}` must occupy one path segment. |
| `DAYSPLICE_AW_CHUNK_MS` | `21600000` (6h) | Longest ActivityWatch read per request. |
| `DAYSPLICE_AW_MIN_CHUNK_MS` | `60000` (1m) | Smallest chunk when a saturated response is bisected. |
| `DAYSPLICE_AW_MAX_EVENTS` | `1000` | Event `limit` sent upstream. |
| `DAYSPLICE_AW_MAX_REQUESTS` | `64` | Upstream requests per bucket per read. |
| `DAYSPLICE_AW_MAX_RANGE_MS` | `1209600000` (14d) | Longest range accepted by `/api/v1/activity` and `/api/v1/timeline`. |
| `DAYSPLICE_AW_TIMEOUT_MS` | `5000` (5s) | Upstream timeout. |
| `DAYSPLICE_ROLLUP_MAX_CHUNKS` | `60` | Upstream read chunks per `/api/v1/reports/rollup` request. |
| `DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES` | `800` | Completed past-day aggregates held in memory. `0` disables caching. Nothing is written to disk and no titles, URLs or notes are kept. |
| `DAYSPLICE_ROLLUP_CACHE_TTL_MS` | `600000` (10m) | In-memory cache lifetime. |

### MCP

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_MCP_TOKEN` | None | Single local MCP bearer token, minimum 32 characters. `DAYSPLICE_MCP_TOKEN_FILE` is preferred. |
| `DAYSPLICE_MCP_SCOPES` | Safe read-only set | Comma-separated scopes granted to `DAYSPLICE_MCP_TOKEN`. Sensitive scopes stay off unless listed. |
| `DAYSPLICE_MCP_TOKEN_FILE` | None | Owner-only (`0600`) token file read by the stdio server. |
| `DAYSPLICE_URL` | `http://127.0.0.1:43110` | Loopback origin targeted by `daysplice status` and the stdio MCP server. |
| `DAYSPLICE_MCP_TIMEOUT_MS` | `10000` | Timeout for loopback calls from the stdio server, `500`–`60000`. |
| `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS` | `false` | Enables proposal tools on both transports. Still requires write scopes on the token and human approval in the UI. |
| `DAYSPLICE_MCP_PROPOSAL_TTL_MS` | `600000` (10m) | Pending proposal lifetime, `10000`–`3600000`. |

See [MCP](mcp.md) for the scope list and what each one reveals.

## Where the settings live in the app

Runtime preferences you can change without a restart are in **Settings** in the web UI, backed by authenticated UI-session endpoints:

- Appearance
- Icons and privacy
- AI and MCP provider choice
- Local storage status

Those endpoints reject MCP tokens with `403`.
A change made in Settings takes effect for the running process.
A change made with `daysplice config set` for a restart-required key takes effect on the next start.

## Health and diagnosis

```sh
daysplice status
daysplice status --json
```

`status` reports the service, ActivityWatch reachability and `config.json` validity without printing a secret.
`GET /api/v1/health` reports the service alone and does not contact ActivityWatch.
If ActivityWatch is down but the service is up, the app still loads and offers the demo workspace.
