# Daysplice

**Shape your time.** Daysplice is a local-first web app for reviewing ActivityWatch history, editing your day and week, and exploring how your time divides across projects and categories.

[Roadmap](docs/ROADMAP.md) · [Docker](docs/DOCKER.md) · [Design principles](docs/DESIGN.md) · [Technology decisions](docs/STACK.md) · [CLI & completions](docs/CLI.md) · [Local MCP server](docs/MCP.md) · [Bring-your-own AI](docs/AI.md) · [Desktop portability](docs/DESKTOP-PORTABILITY.md) · [Issues](https://github.com/devmarkpro/daysplice/issues) · [Milestones](https://github.com/devmarkpro/daysplice/milestones)

## Workspace links

Open `/day` for today, `/week/2026-03-09` for a specific week, `/month/2026-03`, `/quarter/2026-Q1`, `/year/2026`, `/custom/2026-02-15/2026-03-20` for long-range rollups, `/reports/custom/2026-03-12/2026-03-14` for a detailed report range, or `/settings` for Appearance, Icons & privacy, and local storage status.
Prefix any of these paths with `/demo` to use the synthetic workspace.
Back and Forward restore the view, date and filters.
Existing `?view=` bookmarks still work.

## Connect an external agent

Run `daysplice mcp setup claude` or choose **Settings → AI & MCP → MCP**. Setup also supports `codex`, `agy` and `opencode`.
Ask about one day's sessions, focus over up to 336 hours or calendar totals for up to 366 days. [Grant `read:ai`](docs/MCP.md) to share saved reports and Autopilot run summaries. Work Block proposals require approval in Daysplice.

## Organize completed work

[Autopilot](docs/AI.md#autopilot) starts off. In **Settings → AI & MCP → Autopilot**, choose the actions and schedule, then preview the first run.
Use **Pause** to stop future work or **Undo this Autopilot run** to revert untouched changes. Try it offline at `/demo/settings`.
For scheduled scripts, provision a trigger file with `daysplice ai autopilot token create` and run `daysplice ai autopilot run --date yesterday --json` against the running service.

## Review a period

Open **Reports → Narrative** or **Narrative review** on a weekly or longer view. Preview the aggregates, generate the review and follow its citations.
Use [Markdown export](docs/AI.md#narrative-reviews) to share it.

## Review unassigned work

Open **Rules → Suggest assignments and rules** to preview a day and request suggestions from the active catalog.
Check the suggested rule's sample before applying it to all history. See [assignment suggestions](docs/AI.md#assignment-suggestions).
When a large group needs a new project or category, choose **Reports → Organize → Suggest names**.
Each accepted name opens its rule for a dry run. See [new project and category names](docs/AI.md#new-project-and-category-names).

## Name the sessions in a day

In **Edited → Sessions**, choose **Title my day**. Preview the unnamed sessions, then request suggestions and edit the ones you want to keep.
**Accept selected** saves the batch as one change. Use **Undo** to restore the previous labels.
See [session titles](docs/AI.md#session-titles) for examples.

## Write a standup

Open **Daily brief & standup** under the Edited total in Day. Check the [activity preview](docs/AI.md#preview-a-day), generate a brief and follow the citations back to the timeline.
Edit your draft and copy it as plain text or Markdown. Try `/demo/day/2026-03-09` without a provider.
See [Daily brief and standup](docs/AI.md#daily-brief-and-standup) for setup and storage.

## Preview AI data

Open **Settings → AI & MCP → Data**, choose a feature and date, and select **Preview data**.
You can see the exact JSON locally before using a CLI.
Try it with invented activity at `/demo/settings`.
See [AI settings](docs/AI.md) for the defaults, exclusions and history.
Daysplice disables the shell, apps and plugins for each Codex request without changing your Codex settings.
If a connection test passes but generation fails, check the [output error](docs/AI.md#error-classes).

## Inspect watcher evidence

Expand a session or interval in Day, or select a block in Week, and choose **Watcher details**.
Expand an event to see its ID, timestamps and the fields supplied by that watcher.
**Contributing** means the event helped explain Observed time during this interval.
**Overlapping** means it happened at the same time, not that the work took longer.
**Unverified** means Daysplice could not establish which events contributed.
Try the notebook example at `/demo/day/2026-03-09` without contacting ActivityWatch.

`GET /api/v1/watcher-evidence?deviceId=...&start=...&end=...` requires a local UI session.
It discovers the device’s current ActivityWatch buckets, including unfamiliar types and secondary window sources.
An overlapping event adds context, not time.
Events without a stable ID or a reliable timeline match are marked unverified.
The service reads up to 26 hours, 32 buckets and 100 events per bucket, with a 64 KiB event budget per bucket.
A partial result means some details were unavailable or limited.
Narrow the interval to inspect a busy stream.

Treat watcher details as sensitive: they can include page content, workspace paths and arbitrary text.
Daysplice withholds marked private events, minimizes web URLs and masks common credential fields, but cannot identify every secret in free text.
The inspection response stays local and separate from AI packets.

## Choose watcher context for AI

In **Settings → AI & MCP → Data**, choose a day and open **Choose watcher fields → Discover fields**.
Eligible fields from current and new watchers start selected for Daily Brief, session titles and assignment suggestions.
Turn off a source or field, choose a transformation, or switch to **This feature only** before editing.
Save changes and use **Preview data → View packet JSON** to check what your provider would receive.
New Autopilot setups also offer watcher context, but existing standing approvals do not expand automatically.
See [watcher context](docs/AI.md#watcher-context) for limits and exclusions.
See `fixtures/contracts/watcher-evidence.v1.json` for an invented response.

## Find work by watcher field

Choose **Find time → Watchers** in Day or Reports, or **Week agenda → Watchers** in Week.
Select a watcher and field and search by value, for example a project name or programming language.
Values can overlap, so the total counts each matching active interval only once.
**Show capture** takes you back to the supporting activity.
In a complete Edited day or week, use **Preview assignment** to review a one-time rule and choose **Apply** to save it.
It uses the existing batch operation and Undo, not an automatic rule for future activity.

For external agents, grant `read:watchers` separately to enable `daysplice_get_watcher_context`.
Use [MCP field controls](docs/MCP.md#watcher-context) to narrow what the token can see.

## Find an interval

Choose **Find time** in Day or Reports, or **Agenda** in Week.
On a phone, look for the clock in Day and Reports.
Enter a start time to find the matching interval, or add an end time to check the totals for that range.
Choose a row to see its original bounds and open it in the timeline.
If the clock repeats, choose the earlier or later occurrence.
In Edited, a manual entry can divide a hidden interval into two selectable pieces.
The dashboard requests their dates, bounds and durations with `x-daysplice-hidden-coverage: 1` on report summaries.
Without that header, the service returns the original report shape.

## Review a day or week

Open **Review queue** in Day’s **Find time** dialog or the **Week agenda**.
Check time without a project or category, repeated assignments, unknown coverage and confirmed idle time.
The same interval can appear in several groups, so don't add the durations together.
Choose **Inspect** to see the original interval, or **Open session** in Day to check the surrounding work.
Pending proposals open in Agent approvals for review.
Nothing changes just by opening the queue.

## Explore reports

Open `/demo/reports` to explore sample activity without connecting to ActivityWatch.
Reports starts with one question at a time.
Choose a section such as **Focus** or **Tools**, or use **All sections** to compare charts on the same page.
A link such as `/demo/reports/week/2026-03-09#focus` opens that section directly.
On phones, expand the presets and export control in Custom for shortcuts, CSV downloads and eligible Reports ranges.

Use **Day ribbons** to see the order of intervals, **Focus rhythm** to compare the same time across days, or **Compare periods** to see which projects or categories gained or lost recorded time.
Open **Graph** to see which apps and sites you switch between, the groups of tools you work in and the tools you use on their own.
Select a tool for its local graph and supporting intervals, or use the tools and switches tables from the keyboard.
The demo has one week of data, so the comparison offers a three-day example within that week.
In **Edited**, choose **Edit** in the Week inspector or beside a supporting interval in Reports to make a correction without leaving your view.

Most charts need projects and categories.
When a lot of time is unassigned, open **Organize** to see how much is organized and the biggest unassigned groups by app, website and repeated title word.
Pick a project or category for a group and choose **Review rule** to dry run it in the rule builder before it changes anything.

## Project status

Day, week, rules, visual reports, CSV export, read-only local MCP reads, and UI-approved MCP edit and rule proposals (#5–#25). The portable local web client and Fastify service expose `/api/v1/health`, `/api/v1/devices`, `/api/v1/activity`, `/api/v1/timeline`, `/api/v1/reports/summary`, `/api/v1/session`, `/api/v1/edits/*` (including UI-session-authenticated `/api/v1/edits/proposals*`), and scoped-token `/api/v1/mcp/*` over loopback, paired with a standalone local stdio MCP server (`npm run mcp`, documented in [docs/MCP.md](docs/MCP.md)). Open `/` for live ActivityWatch review or `/demo` for the labeled synthetic demo with zero ActivityWatch traffic. People can switch between **Day**, **Week**, and **Reports** while sharing date/range, device, timezone, project, category, and **Edited** / **Observed** filters; edit entries via forms or direct drag/keyboard gestures; organize work with independent projects, reusable global categories, browser website attribution, and deterministic rules with dry-run previews; explore distribution rings, category and focus heatmaps, daily focus lines, treemaps, Sankey flows, accessible tables, interval drill-down, and filtered CSV exports; connect a local stdio MCP client with default redaction of titles, URLs, notes, and rule patterns; and review, approve, reject, audit, and undo authorized MCP entry, project, category, and rule-revision proposals (sharing the UI dry-run engine, manual-override preservation, and all-history scope warning) from the **Agent approvals** UI panel.

Open the **design showcase** at [`/design` in development](http://127.0.0.1:5173/design) or [`/design` in the built app](http://127.0.0.1:43110/design) to compare a synthetic day and week. You can select blocks, filter by category and try the offline state without contacting ActivityWatch. The resize handles are a preview.

In development, `/design/controls` previews the shared Daybreak controls with your saved appearance.
The gallery works with the client alone (`npm run dev:client`) and makes no service requests.
Try [a fragmented day](http://127.0.0.1:5173/design/controls?sample=fragmented) to inspect 3,000 invented captures, then open Week or Reports with the same data.
Open [Quick switches](http://127.0.0.1:5173/design/controls?sample=switches) to inspect 480 quarter-second captures, eight at a time.
Reload to reset the edits, or choose the example name to return to the gallery.

## Review your time

On desktop, choose the range beside the date and use **Review** to return from Reports.
Open **Rules** to try a different preview date without changing the day you are reviewing.
Close a rule or catalog draft to keep editing or discard unsaved changes.

On phones, use **More** for longer ranges, the device picker, projects, rules and approvals.
Tap the active time above Day to reach the full **Edited** or **Observed** breakdown.
Open **Filters** for the color key, project and category.

Busy days open in **Sessions** and busy weeks in **Overview**.
Expand a session or select a half hour to see its activity, then edit one interval or choose **Inspect** to locate it in **Intervals**.
Changing only a captured interval's category or project keeps its original app or site.
For repeated assignments, use **Rules** to preview the effect before applying a rule.

In **Intervals**, choose a point on the Day strip and select **Edit** beside an interval.
In the detailed Week grid, use **Jump** to skip to an hour and select a block to see its details.
Choose **Full width timeline** to hide the summary on desktop.

Type part of a name in **Project** or **Category** to find an assignment.
Choose a match or select **Create** to add the name with the suggested color.
You can change the color later in **Projects & categories**.
An interval updates right away.
Entries, batches, Work Blocks and rules still wait for you to save or apply the change.
Cancelling a draft leaves any new names in the catalog.
Undo reverses one change at a time.
Filters search existing names, including archived items, without creating anything.

Open **Appearance** in the header to follow the system or choose light or dark mode.
The [Daybreak design](docs/DESIGN.md#daybreak) uses the Glow accent by default.
Choose **Lagoon** for the previous teal or keep your saved color.
Pick the surface tone, accent color and day spacing you prefer.
The browser remembers these settings locally.

## Run with Docker

Start the Web UI, API, SQLite storage, and dual-transport MCP server (`http://127.0.0.1:43110/mcp` and `docker exec -i` stdio) in one container (~62 MB compressed, multi-arch `linux/amd64` and `linux/arm64`):

```sh
docker run -d --name daysplice \
  -p 127.0.0.1:43110:43110 \
  --add-host=host.docker.internal:host-gateway \
  -v daysplice-data:/data \
  -e TZ=Europe/Amsterdam \
  --restart unless-stopped \
  devmarkpro/daysplice:latest
```

Also published at `ghcr.io/devmarkpro/daysplice` (`latest` for stable releases, `nightly` for `main`, and semver tags per release). See [docs/DOCKER.md](docs/DOCKER.md) for Linux `--network=host`, [compose.yaml](compose.yaml), and stdio/HTTP MCP client setup.

## Start here

Requires Node.js 26 LTS (`26.15.0`, pinned in `.nvmrc` and `.node-version`) and npm 11 (`11.21.3`).

```sh
npm ci
npx playwright install chromium
```

### Development

Run the Fastify local API (`127.0.0.1:43110`) and Vite client (`127.0.0.1:5173`, proxying `/api` only) together:

```sh
npm run dev
```

You can also run either side independently with `npm run dev:server` (which starts the API in `--no-serve-client` / `DAYSPLICE_SERVE_CLIENT=false` mode so no client build is required) and `npm run dev:client`.

### Production build and single-process loopback start

Build the Vite client (`dist/client`), TypeScript server (`dist/server`), standalone stdio MCP server (`dist/mcp`), and `daysplice` CLI (`dist/cli`), then serve the web UI and API from one loopback process:

```sh
npm run build
npm start
```

Or use the structured `daysplice` CLI (`./dist/cli/cli/main.js`, declared under `package.json` `"bin"`):

```sh
./dist/cli/cli/main.js --help          # Show CLI commands and options (bare invocation also prints help)
./dist/cli/cli/main.js serve --open    # Start the loopback UI/API and open it in your browser
./dist/cli/cli/main.js status --json   # Check local Daysplice service, ActivityWatch, and config.json health
./dist/cli/cli/main.js config show     # Print resolved OS data paths and secret-free effective settings
./dist/cli/cli/main.js config get icons.fetchOnline
./dist/cli/cli/main.js config set icons.fetchOnline false
./dist/cli/cli/main.js config unset icons.fetchOnline
./dist/cli/cli/main.js icons status --json   # Inspect cached app/site icon store and preferences
./dist/cli/cli/main.js icons refresh --all   # Re-fetch cached icons (also supports --domain / --app)
./dist/cli/cli/main.js icons clear           # Remove all locally cached icon files
./dist/cli/cli/main.js mcp token create --id claude-readonly --write-token-file ~/.config/daysplice/mcp.token --register
./dist/cli/cli/main.js mcp serve --token-file ~/.config/daysplice/mcp.token
./dist/cli/cli/main.js completion zsh  # Also supports bash and fish; see docs/CLI.md
```

To package a self-contained zero-Node executable (`dist/sea/daysplice` / `dist/sea/daysplice.exe`) with the web UI embedded in memory via Node 26 SEA and verify it with `node` removed from `PATH`:

```sh
npm run build:sea
npm run verify:sea
```

See [docs/CLI.md](docs/CLI.md) for prebuilt release downloads, checksums, macOS Gatekeeper notes, and shell completion setup.

To connect a local stdio MCP client (read-only, calling loopback Fastify with a scoped local token and never opening SQLite), generate a token with `npm run mcp:token`, add its `tokenSha256` to owner-only `config.json`, and run `npm run mcp`. See [docs/MCP.md](docs/MCP.md) for full stdio setup, scopes, tool schemas, capabilities, hosted-model privacy warnings, and error handling.

Open `http://127.0.0.1:43110` for live day, week, and reports review, `http://127.0.0.1:43110/demo` for the labeled synthetic demo (zero ActivityWatch traffic), or query `http://127.0.0.1:43110/api/v1/health` (does not contact ActivityWatch). Read-only device discovery, bounded activity reads, canonical observed timeline reconstruction, and shared activity reports (capped at 14 days / 336 hours) are available at `/api/v1/devices`, `/api/v1/activity?deviceId=...&start=...&end=...`, `/api/v1/timeline?deviceId=...&date=YYYY-MM-DD` (or `start=...&end=...`), and `/api/v1/reports/summary?deviceId=...&date=YYYY-MM-DD&basis=edited` (or `start=...&end=...` with optional `projectId` and `categoryId`), plus bounded long-range rollups up to 366 calendar days at `/api/v1/reports/rollup?horizon=month&month=YYYY-MM&deviceId=...` (also supporting `quarter=YYYY-Qn`, `year=YYYY`, and `custom` with `startDate` and `endDate`). Combined Observed/Edited timeline reads, organization catalog reads, assignment rule reads/previews/applies, revision history, UI session exchange, and authenticated mutations live at `/api/v1/session`, `/api/v1/edits/timeline`, `/api/v1/edits/organization`, `/api/v1/edits/projects`, `/api/v1/edits/categories`, `/api/v1/edits/overrides`, `/api/v1/edits/batch-assign`, `/api/v1/edits/work-blocks` (including `/:blockId/split`, `/merge`, `/:blockId/convert-to-entry`, and `/repair-corrections`), `/api/v1/edits/rules`, `/api/v1/edits/rules/preview`, `/api/v1/edits/revisions`, `/api/v1/edits/entries` (including `/:entryId/split` and `/merge`), `/api/v1/edits/hide`, `/api/v1/edits/correct`, `/api/v1/edits/restore`, and `/api/v1/edits/undo`.

#### Configuration environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_HOST` | `127.0.0.1` | Loopback bind host (`127.0.0.1`, `localhost`, or `::1`; `0.0.0.0` / `::` permitted only when `DAYSPLICE_CONTAINER_MODE=true`). |
| `DAYSPLICE_CONTAINER_MODE` | `false` | Explicit container opt-in (set in the Docker image) enabling container wildcard bind (`0.0.0.0`/`::`) and ActivityWatch host-gateway aliases (`host.docker.internal`, `host.containers.internal`) while keeping HTTP `Host` and `Origin` checks strictly loopback. |
| `DAYSPLICE_PORT` | `43110` | Local service port (`0` selects an ephemeral port for standalone/single-process runs; `npm run dev` requires `1`–`65535`). |
| `DAYSPLICE_CLIENT_PORT` | `5173` | Vite dev server port during `npm run dev`. |
| `DAYSPLICE_DATA_DIR` | `./data` in a source checkout; OS app data dir in standalone `daysplice` CLI | Injectable local data directory path (also checked for optional owner-only `config.json`). |
| `DAYSPLICE_CONFIG_PATH` | `<dataDir>/config.json` (if present) | Optional explicit owner-only JSON config file (`0600` on POSIX) supporting `reportingTimeZone`, `activityWatchUrl`, `activityWatchApiKey`, `mcpTokens`, `icons`, `review`, and `ai`. |
| `DAYSPLICE_MCP_TOKEN` | None | Optional single local MCP Bearer token (min 32 chars) registered on Fastify or consumed by the stdio MCP process (`DAYSPLICE_MCP_TOKEN_FILE` preferred for MCP). |
| `DAYSPLICE_MCP_SCOPES` | Safe read-only defaults | Optional comma-separated user-granted scopes for `DAYSPLICE_MCP_TOKEN` on Fastify (sensitive scopes stay OFF unless explicitly listed). |
| `DAYSPLICE_MCP_TOKEN_FILE` | None | Recommended owner-only (`0600` on POSIX) token file path read by the stdio MCP server (`npm run mcp`). |
| `DAYSPLICE_URL` | `http://127.0.0.1:43110` | Loopback Daysplice Fastify origin targeted by `daysplice status` and the stdio MCP server (`npm run mcp`). |
| `DAYSPLICE_MCP_TIMEOUT_MS` | `10000` (10s) | Request timeout for loopback Fastify calls made by the stdio MCP server (`500`–`60000` ms). |
| `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS` | `false` | Optional MCP opt-in (`true`) enabling entry, project, category, Work Block, and rule-revision proposal tools on stdio `daysplice mcp serve` and Streamable HTTP `POST /mcp` (still requires server `write:entries`/`write:organization`/`write:rules` token scopes and human UI approval). |
| `DAYSPLICE_MCP_PROPOSAL_TTL_MS` | `600000` (10m) | Expiry TTL for pending MCP edit proposals on Fastify (`10000`–`3600000` ms). |
| `DAYSPLICE_CLIENT_DIST_DIR` | `./dist/client` | Injectable built client directory served in single-process mode. |
| `DAYSPLICE_TIMEZONE` | Machine IANA timezone | Reporting timezone returned in service contracts. |
| `DAYSPLICE_AW_URL` | `http://127.0.0.1:5600` | Injectable loopback ActivityWatch base URL (`http:` or `https:`, no credentials/query/fragment). |
| `DAYSPLICE_AW_API_KEY` | None | Optional server-side bearer key for ActivityWatch (never logged or returned to clients). |
| `DAYSPLICE_AW_BUCKETS_PATH` | `/api/0/buckets/` | Fixed ActivityWatch bucket discovery path. |
| `DAYSPLICE_AW_EVENTS_PATH_TEMPLATE` | `/api/0/buckets/{bucketId}/events` | Fixed ActivityWatch events path template (`{bucketId}` required as one path segment). |
| `DAYSPLICE_AW_CHUNK_MS` | `21600000` (6h) | Maximum duration per ActivityWatch event read chunk. |
| `DAYSPLICE_AW_MIN_CHUNK_MS` | `60000` (1m) | Smallest chunk width used when bisecting saturated responses. |
| `DAYSPLICE_AW_MAX_EVENTS` | `1000` | Per-request event `limit` sent to ActivityWatch. |
| `DAYSPLICE_AW_MAX_REQUESTS` | `64` | Maximum upstream HTTP requests per bucket per read. |
| `DAYSPLICE_AW_MAX_RANGE_MS` | `1209600000` (14d) | Maximum query range accepted by `/api/v1/activity` and `/api/v1/timeline`. |
| `DAYSPLICE_AW_TIMEOUT_MS` | `5000` (5s) | Upstream request timeout for ActivityWatch reads. |
| `DAYSPLICE_ROLLUP_MAX_CHUNKS` | `60` | Maximum `<=7`-day upstream read chunks per `/api/v1/reports/rollup` request (`1`–`366`). |
| `DAYSPLICE_ROLLUP_CACHE_MAX_ENTRIES` | `800` | Maximum completed past-day aggregate entries kept in process memory for long-range rollups (`0` disables caching; never written to disk or containing private titles/URLs/notes). |
| `DAYSPLICE_ROLLUP_CACHE_TTL_MS` | `600000` (10m) | In-memory TTL for cached completed past-day rollup facts (`0`–`86400000` ms). |
| `DAYSPLICE_SERVE_CLIENT` | `true` | Set to `false` when running the API without static client serving. |
| `DAYSPLICE_UI_BOOTSTRAP_SECRET` | Random per process | Optional shared bootstrap secret for establishing UI sessions via `POST /api/v1/session` (auto-generated by `npm run dev` between Vite proxy and Fastify; never logged). |
| `DAYSPLICE_LOG` | `false` | Enable Fastify request logging with headers, keys, queries, notes, and payloads redacted. |

### Verification commands

```sh
npm run check         # OpenSpec strict validation, typecheck, lint, Vitest, build, Playwright
npm run check:spec    # Validate OpenSpec specs and changes in strict mode
npm run typecheck     # Strict TypeScript checks across domain, contracts, client, server and tools
npm run lint          # ESLint + portable layer import/global boundary enforcement
npm run test          # Vitest unit, contract, boundary, client and service lifecycle tests
npm run test:e2e      # Playwright shell and showcase tests against the built loopback server
npm run spec -- list  # Inspect active OpenSpec changes
```

### Continuous integration and visual baseline

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs `npm ci --ignore-scripts`, `check:spec`, `typecheck`, `lint`, `test`, `build`, and `test:e2e` on pushes to `main`, on pull requests, and on manual dispatch.
It runs without a live ActivityWatch server (`DAYSPLICE_AW_URL=http://127.0.0.1:1`).
CI sets `DAYSPLICE_VISUAL=1` to compare [six showcase images and two working Day images](docs/DESIGN.md#compare-and-update-reference-images).
Native runs skip the pixel comparisons because fonts differ across systems.

- Runner: `ubuntu-24.04`
- Container: `mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199` (multi-arch Linux `amd64`/`arm64` with Chromium and Noble fonts preinstalled)
- Toolchain: Node `26.15.0` (from `.node-version`), `@playwright/test` `1.66.1`
- Browser defaults ([playwright.config.ts](playwright.config.ts)): headless Chromium, `en-US`, `UTC`, `dark` color scheme, `1440x900`, `deviceScaleFactor: 1`, animations disabled for screenshot assertions

#### Local reproduction

Run the full pipeline locally with the pinned Node version:

```sh
npm ci
npx playwright install chromium
npm run check
```

To reproduce the pinned Linux Chromium and font baseline locally via Docker without overwriting your host `node_modules` (the Playwright container bundles Node `26.15.1`, which satisfies `package.json` `engines`, while CI overlays Node `26.15.0` from `.node-version`):

```sh
docker run --rm --platform linux/amd64 --ipc=host --init -e DAYSPLICE_VISUAL=1 \
  -v "$PWD":/work -v /work/node_modules -w /work \
  -e TZ=UTC -e DAYSPLICE_AW_URL=http://127.0.0.1:1 -e DAYSPLICE_TIMEZONE=UTC \
  mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 \
  bash -lc "npm ci --ignore-scripts && npm run check"
```

On Linux hosts, mount a user-owned temporary directory for `/work/node_modules` and pass `--user` so `npm ci` can write dependencies and generated `dist/`, `playwright-report/`, and `test-results/` files keep your user ownership instead of `root`:

```sh
tmp_modules=$(mktemp -d)
docker run --rm --platform linux/amd64 --ipc=host --init -e DAYSPLICE_VISUAL=1 \
  --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/work -v "$tmp_modules":/work/node_modules -w /work \
  -e TZ=UTC -e DAYSPLICE_AW_URL=http://127.0.0.1:1 -e DAYSPLICE_TIMEZONE=UTC \
  mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 \
  bash -lc "npm ci --ignore-scripts && npm run check"
rm -rf "$tmp_modules"
```

#### Failure artifacts

Playwright retains traces and failure screenshots in `test-results/` and writes an HTML report to `playwright-report/` (both gitignored):

- **Local runs:** open the report with `npx playwright show-report`, or open a single trace with `npx playwright show-trace test-results/<test-dir>/trace.zip`.
- **GitHub Actions:** when a CI run fails, the workflow uploads `playwright-report/` and `test-results/` as `playwright-failure-artifacts-<run_id>-<run_attempt>` (retained for 14 days). Download and unzip the artifact from the run summary, then run `npx playwright show-report <unzipped-dir>/playwright-report` or `npx playwright show-trace <unzipped-dir>/test-results/<test-dir>/trace.zip`.

### Synthetic fixtures and contract vectors

Plain versioned JSON fixtures live under `fixtures/` (see [fixtures/README.md](fixtures/README.md)) and are validated by pure Zod schemas in `src/contracts/`:

- `fixtures/contracts/health.v1.json`: `/api/v1/health` v1.0 wire contract.
- `fixtures/contracts/devices.v1.json`: `/api/v1/devices` v1.0 wire contract.
- `fixtures/contracts/device-activity.v1.json`: `/api/v1/activity` v1.0 wire contract.
- `fixtures/contracts/timeline.v1.json`: `/api/v1/timeline` v1.0 observed timeline wire contract.
- `fixtures/contracts/browser-attribution.v1.json`: `/api/v1/timeline` v1.0 observed timeline with optional browser-to-website attribution and private-session fallback.
- `fixtures/contracts/api-error.v1.json`: sanitized API error envelope v1.0 wire contract.
- `fixtures/contracts/ui-session.v1.json`: authenticated UI session and CSRF token v1.0 wire contract.
- `fixtures/contracts/edit-mutation.v1.json`: timeline edit mutation result v1.0 wire contract.
- `fixtures/contracts/edit-split-mutation.v1.json`: atomic entry split mutation result v1.0 wire contract.
- `fixtures/contracts/edit-merge-mutation.v1.json`: atomic entry merge mutation result v1.0 wire contract.
- `fixtures/contracts/edit-batch-assign-mutation.v1.json`: atomic batch session/range assignment mutation result v1.0 wire contract.
- `fixtures/contracts/edit-work-block-mutation.v1.json`: Captured Work Block lifecycle mutation result v1.0 wire contract.
- `fixtures/contracts/edited-timeline.v1.json`: combined Observed and Edited timeline v1.0 wire contract.
- `fixtures/contracts/edit-revisions.v1.json`: monotonic edit revision log v1.0 wire contract.
- `fixtures/contracts/entry-conflict.v1.json`: structured `409 entry-conflict` payload v1.0 wire contract.
- `fixtures/contracts/organization.v1.json`: `/api/v1/edits/organization` flat projects and global categories v1.0 wire contract.
- `fixtures/contracts/rules.v1.json`: `/api/v1/edits/rules` ordered deterministic assignment ruleset v1.0 wire contract.
- `fixtures/contracts/rules-preview.v1.json`: `/api/v1/edits/rules/preview` read-only dry-run diff and match explanation v1.0 wire contract.
- `fixtures/contracts/report-summary.v1.json`: `/api/v1/reports/summary` shared activity report totals, breakdowns, and drill-down intervals v1.0 wire contract.
- `fixtures/contracts/mcp-capabilities.v1.json`, `mcp-observed-activity.v1.json`, `mcp-edited-timeline.v1.json`, `mcp-rules.v1.json`, `mcp-report-summary.v1.json`, `mcp-proposal.v1.json`, `mcp-rule-proposal.v1.json`, `mcp-proposals-list.v1.json`, `ui-agent-proposals.v1.json`: scoped, bounded, default-redacted local MCP `/api/v1/mcp/*` and UI approval `/api/v1/edits/proposals*` v1.0 wire contracts.
- `fixtures/contracts/interval-vectors.v1.json`: runtime-independent inputs and expected interval outputs for adjacent merging, device isolation, overlaps, duplicate evidence, idle conflicts, missing coverage, midnight crossings, both DST transitions (23-hour and 25-hour days), sub-minute rounding, and arbitrary ranges.
- `fixtures/synthetic/dense-week.v1.json`: deterministic 7-day multi-device synthetic ActivityWatch dataset (`2026-03-09` through `2026-03-15` in `America/New_York`) for fake-upstream testing, design reference screens, and demo mode.

Read [AGENTS.md](AGENTS.md) for the development workflow and the shipped [day review spec](openspec/specs/day-review/spec.md) for the read-only day review behavior.

## Working with coding agents

You can use Antigravity CLI, Claude Code, Codex, OpenCode, Pi or omp in this repository. They all read [AGENTS.md](AGENTS.md) and the same skills, so switching between them doesn't change the rules. [Agent setup](.agents/README.md) lists what each tool loads and how to add a skill.

Ask your agent to use the `review-daysplice-change` skill before you open a pull request. It runs the checks above and a local [CodeRabbit](https://docs.coderabbit.ai/cli) review, which needs the CodeRabbit CLI and a free account. CodeRabbit receives the diff, so keep real activity data out of it.

## Product direction

| Reference | What to borrow |
| --- | --- |
| [Dayflow](https://github.com/JerryZLiu/Dayflow) | A readable day of activity cards. Start with app and window events, without taking screenshots. |
| [Timing](https://timingapp.com/help/quick-start) and [reports](https://timingapp.com/help/reports) | Turn a timeline selection into a project entry. Let users choose the source of report totals. |
| [Memtime](https://www.memtime.com/how-it-works) | Keep private activity alongside the timesheet and offer different levels of detail. |
| [Toggl Track](https://support.toggl.com/en-us/article/the-timeline-feature-1txzwm1/) | Create an entry from captured activity in a calendar view. |
| [ActivityWatch](https://docs.activitywatch.net/en/latest/features/user-interface.html) | Reuse existing capture and device history. Focus this UI on reviewing and correcting the day. |
