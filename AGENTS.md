# Working on Daysplice

Start with README.md, docs/ROADMAP.md and docs/STACK.md. Read docs/DESIGN.md before UI or chart work. Check GitHub Issues and the Daysplice roadmap project for priority, dependencies and current status. Keep issue acceptance criteria aligned with the relevant OpenSpec scenarios.

Use Node 26 LTS (`26.15.0`, pinned in `.nvmrc` and `.node-version`) with `npm ci` and `npm run spec -- list` to discover active work. Prefer the pinned CLI via `npm run spec -- <command>`.

## Commands

- `daysplice mcp setup [claude|codex|agy|opencode]` prints token-file guidance. Keep the CLI and Settings on `src/shared/mcpSetup.ts`.
- `npm run dev` starts the Fastify local API (`dev:server`) and Vite dev server (`dev:client`, proxying `/api` only) on loopback.
- `daysplice ai autopilot token create` registers a trigger file. Use `daysplice ai autopilot run|status|pause|resume` with the running service.
- `npm run build` builds the Vite client (`dist/client`), TypeScript server (`dist/server`), standalone stdio MCP server (`dist/mcp`), and `daysplice` CLI (`dist/cli`).
- `npm run build:bundle` builds `dist/client` and bundles `src/cli/main.ts` into a single minified `dist/bundle/daysplice.cjs` plus validated client assets and minimal runtime `package.json` for container packaging.
- `npm run build:docker` builds the minimal multi-stage Alpine Docker image (`daysplice:local`, non-root UID `10001`, zero `npm`/`yarn`/`corepack`/`node_modules`, ~62 MB compressed). See `docs/DOCKER.md`.
- `npm run verify:docker` verifies the built Docker image end-to-end with read-only rootfs across UI routes, strict loopback `Host` enforcement, `host.docker.internal` ActivityWatch with loopback `Host` rewriting, SQLite persistence across restarts, `status`, stdio MCP over `docker exec -i`, Streamable HTTP MCP at `POST /mcp`, write-proposal UI approval + Undo, and graceful `SIGTERM`.
- `npm run build:sea` bundles `src/cli/main.ts` with Vite and builds a self-contained zero-Node Node 26 SEA executable (`dist/sea/daysplice` / `dist/sea/daysplice.exe` + `.sha256`) with `dist/client` embedded in memory via `node:sea` (ad-hoc signed on macOS).
- `npm run verify:sea` verifies the built SEA executable with `node` removed from `PATH` across CLI commands, embedded web UI routes, authenticated `node:sqlite` edits, `status`, and real stdio `mcp serve`.
- `npm start` starts the single-process loopback server serving the built client and `/api/v1/*` routes (`health`, `devices`, `activity`, authenticated `watcher-evidence`, `timeline`, `session`, authenticated `settings`, `icons/{site,app}/*`, authenticated `icons/cache*`, authenticated `ai/*`, `reports/summary`, `reports/rollup`, authenticated `edits/*`, and scoped-token `mcp/*`).
- `./dist/cli/cli/main.js` (or `daysplice` via `package.json` `"bin"`) runs the structured CLI: bare `daysplice` / `--help` prints help, `-V`/`--version` prints versions, `daysplice serve` starts the loopback UI/API and stateless Streamable HTTP `/mcp` endpoint (`--host`, `-p/--port`, `--aw-url`, `--timezone`, `--open`, `--demo`, `--no-serve-client`, `--proposal-ttl`, `--allow-mcp-write-proposals`, `--quiet`), `daysplice status` checks service/ActivityWatch/config health (`--json`), `daysplice config show` prints resolved paths and secret-free effective settings (`--json`), `daysplice config get|set|unset` inspects or atomically updates allowlisted non-secret settings in owner-only `0600` `config.json` (`--json`), `daysplice icons status|refresh|clear` inspects, refreshes (`--all`, `--domain`, `--app`), or clears the bounded owner-only icon cache (`--json`), `daysplice ai doctor|setup` diagnoses local AI CLI providers (`--provider`, `--live`, `--timeout`, `--json`) or saves a detected provider to owner-only `0600` `config.json` (`--provider`, `--enable`, `--yes`, `--json`), `daysplice mcp serve` runs the local stdio MCP server (`--url`, `--token-file`, `--timeout`, `--allow-write-proposals`), `daysplice mcp token create` provisions scoped local tokens (`--id`, `--label`, `--scopes`, `--expires`, `--write-token-file`, `--register`, `--json`), and `daysplice completion <zsh|bash|fish>` prints registry-generated shell completion scripts (see `docs/CLI.md`, `docs/DOCKER.md`, and `docs/AI.md`).
- `npm run mcp:token` generates a 256-bit scoped local `dsp_mcp_...` token and `tokenSha256` snippet for owner-only `config.json` (read-only defaults with all sensitive fields redacted).
- `npm run mcp` starts the standalone read-only stdio MCP server (`dist/mcp/mcp/main.js`) calling loopback Fastify with `DAYSPLICE_MCP_TOKEN_FILE` (chmod 600) or `DAYSPLICE_MCP_TOKEN`. See `docs/MCP.md`.
- `npm run check` runs `check:spec` (strict OpenSpec validation), `typecheck`, `lint`, `test` (Vitest), `build`, and `test:e2e` (Playwright day review, demo, live fake-upstream, showcase, and built MCP stdio checks against the built server).
- Compare the six fixed `/design` images and the separate working Day images with `DAYSPLICE_VISUAL=1` in the pinned linux/amd64 container.
  Follow [docs/DESIGN.md](docs/DESIGN.md#compare-and-update-reference-images) for explicit updates.
  Keep ordinary runs read-only for reference images.

## OpenSpec workflow

- Read the relevant shipped specs under openspec/specs/ and the active change under openspec/changes/. Empty shipped specs mean nothing has been archived yet.
- For a new capability, propose its user outcome, scenarios, design trade-offs and testable tasks. Keep decisions specific to one change in its design. Reserve openspec/config.yaml for agreed cross-project guidance.
- Link the issue and change in the PR. During implementation, map each scenario to a test and mark tasks complete as verified. Keep unrelated changes separate.
- Run `npm run check` before handing off. Report which checks ran and any gaps. After verification, archive the completed change and review the resulting spec diff.

## Data and testing

- Use invented fixtures for development, tests, screenshots and agent prompts. Never commit personal exports, titles, URLs or local databases.
- Never open the ActivityWatch database, query a running ActivityWatch server or read `data/` and `exports/` while working on this repository. They contain a real person's activity. Use the fixtures or a fake upstream.
- Keep `GET /api/v1/watcher-evidence` UI-session only and on demand.
  Discover same-device buckets in the adapter, validate typed details against `fixtures/contracts/watcher-evidence.v1.json` and never forward the inspection response to storage, metrics, logs, agents or exports.
  Use only the minimized, consent-bound watcher projection in session AI packets.
  Require `read:watchers` for `daysplice_get_watcher_context` and respect the separate MCP field choices and existing sensitive scopes.
  Check `fixtures/contracts/mcp-watcher-context.v1.json` and keep the scope outside default tokens.
  In the local watcher report, never add point durations or apply a partial assignment preview.
  Check `fixtures/contracts/watcher-context.v1.json` and keep the field scope separate from packet content.
- Keep ActivityWatch reads behind one adapter. Keep editable entries separate from captured evidence. Label Observed and Edited totals independently.
- Keep interval calculations independent of rendering. Test adjacent intervals, overlaps, idle gaps, midnight and daylight-saving transitions using explicit dates and time zones.
- When adding a command or changing a boundary, update this guide and the README in the same change.

## Skills and review

- Shared skills live in `.agents/skills/`. `.claude/skills/` only has links to them. Read `.agents/README.md` before you add a skill or a file for one specific agent.
- Use the `ui-ux-pro-max` skill (`.agents/skills/ui-ux-pro-max/`, requires local `python3`) for every UI addition or change, including small adjustments, accessibility, interaction, chart and React work.
- Before handing off a change, follow the `review-daysplice-change` skill. It covers the issue, the OpenSpec scenarios, `npm run check` and a local CodeRabbit review.
- Layer rules for reviewers are the `path_instructions` in `.coderabbit.yaml`. Update them when a boundary moves. Validate the file with `coderabbit config validate --agent`.
- CodeRabbit does not review pull requests here automatically while the repository has fewer than 10 stars. Comment `@coderabbitai review` on the pull request to start one.
- Without an OpenSpec skill installed, get the same guidance from `npm run spec -- instructions <artifact> --change <name>`.

## Architectural boundaries

- `src/domain/` and `src/contracts/` are pure TypeScript checked with no Node or DOM types (`tsconfig.domain.json`, `tsconfig.contracts.json`) and enforced by ESLint (`eslint.config.mjs`). They cannot import Node built-ins, DOM globals, React, Fastify or SQLite.
- `src/client/` talks to the service only through `DayspliceClient` and its configurable `ClientTransport` (`src/client/api/`). Direct `fetch` is restricted by ESLint to `src/client/api/httpTransport.ts`. The Reports graph's force layout loads with its lazy chunk, so ESLint restricts `d3-` imports to `src/client/reports/graph/activityGraphLayout.ts`.
- `src/server/` separates route registration (`src/server/routes/`), Fastify app creation (`src/server/app.ts`), injectable configuration (`src/server/config.ts`), the single read-only ActivityWatch adapter (`src/server/activitywatch/adapter.ts`), the bounded app/website icon resolver, disk cache, and outbound fetcher (`src/server/icons/`), the isolated Bring-your-own AI CLI provider runtime (`src/server/ai/`, with `src/server/ai/process.ts` as the single AI subprocess runner permitted to import `node:child_process`), isolated SQLite and in-memory persistence behind `TimelineStorageRepository` (`src/server/storage/`), authenticated UI session and scoped local MCP token management (`src/server/auth/`), lifecycle management (`src/server/service.ts` with `start`/`stop`/`restart`), and the CLI entrypoint (`src/server/main.ts`). `createDayspliceService(config, appOptions)` accepts optional read-only `activityWatchAdapter`, `timelineRepository`, `uiSessionManager`, `mcpTokenManager`, `mcpHttpHandler`, `settingsStore`, `iconService`, and `aiService` overrides so tests and external hosts can inject storage, MCP HTTP transport, icon, AI, or capture adapters while keeping SQLite single-writer inside Fastify and `@modelcontextprotocol/*` outside `src/server/`. Direct `fetch` and `node:http`/`node:https` imports in `src/server/` are restricted by ESLint to `src/server/activitywatch/adapter.ts` (including loopback `Host` header rewriting for explicit container host-gateway aliases when `DAYSPLICE_CONTAINER_MODE=true`) and `src/server/icons/fetcher.ts`, `node:child_process` is restricted to `src/server/ai/process.ts` and `src/server/icons/localApps.ts`, and `node:sqlite` / SQLite driver / ORM imports are restricted by ESLint to `src/server/storage/`.
- `src/mcp/` is the standalone local MCP server (`tsconfig.mcp.json` → `dist/mcp/`) built on `@modelcontextprotocol/sdk`, exposing both stdio (`src/mcp/stdio.ts`) and a stateless Web Standard Streamable HTTP handler (`src/mcp/http.ts`, injected into Fastify at `POST /mcp` by `src/cli/commands/serve.ts`). Both transports default to read-only mode (`DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=false`) and optionally expose UI-approved write-proposal tools when enabled alongside server-side `write:entries`/`write:organization`/`write:rules` token scopes (never self-approving). ESLint forbids `src/mcp/` from importing `node:sqlite`, SQLite drivers/ORMs, Fastify, React, `src/server/`, or `src/client/`, and restricts `fetch` strictly to `src/mcp/apiClient.ts` (loopback `/api/v1/mcp/*` allowlist only, no redirects, 256 KiB cap, clear offline errors). Sensitive fields (`titles`, `urls`, `notes`, `rulePatterns`) are redacted server-side by default and released only via user-granted server token scopes.
- `src/cli/` is the extensible `daysplice` CLI orchestration layer (`tsconfig.cli.json` → `dist/cli/`, `package.json` `"bin": { "daysplice": "./dist/cli/cli/main.js" }`) built around one declarative command registry (`src/cli/registry.ts`) and OS-standard app data directory resolution (`src/cli/paths.ts`). ESLint forbids `src/cli/` from importing SQLite directly, React, or `src/client/`, restricts `fetch` strictly to `src/cli/httpClient.ts` (loopback-only, no redirects, 256 KiB cap), and forbids lower layers (`src/domain/`, `src/contracts/`, `src/client/`, `src/server/`, `src/mcp/`) from importing `src/cli/`.
- Contract fixtures and interval test vectors live under `fixtures/contracts/` (`health.v1.json`, `settings.v1.json`, `icon-cache-status.v1.json`, `ai-providers.v1.json`, `ai-run-error.v1.json`, `devices.v1.json`, `device-activity.v1.json`, `watcher-evidence.v1.json`, `timeline.v1.json`, `browser-attribution.v1.json`, `api-error.v1.json`, `ui-session.v1.json`, `edit-mutation.v1.json`, `edit-split-mutation.v1.json`, `edit-merge-mutation.v1.json`, `edit-batch-assign-mutation.v1.json`, `edit-work-block-mutation.v1.json`, `edited-timeline.v1.json`, `edit-revisions.v1.json`, `entry-conflict.v1.json`, `organization.v1.json`, `rules.v1.json`, `rules-preview.v1.json`, `report-summary.v1.json`, `rollup-summary.v1.json`, `mcp-capabilities.v1.json`, `mcp-observed-activity.v1.json`, `mcp-edited-timeline.v1.json`, `mcp-rules.v1.json`, `mcp-report-summary.v1.json`, `mcp-proposal.v1.json`, `mcp-rule-proposal.v1.json`, `mcp-proposals-list.v1.json`, `ui-agent-proposals.v1.json`, `interval-vectors.v1.json`) and synthetic datasets under `fixtures/synthetic/` (`dense-week.v1.json`) in plain versioned JSON so alternative runtimes can verify the same contracts.
- Continuous checks live in `.github/workflows/ci.yml` and run inside the pinned Linux Playwright container image (`mcr.microsoft.com/playwright:v1.66.1-noble@sha256:...`) matching the exact `@playwright/test` version in `package.json`. Keep those pins aligned when upgrading Playwright.

## Product consistency

- Look for existing patterns under `src/client/ui/` and in the working views before adding a control.
  Use UI Pro for alternatives and record adopted decisions in `docs/DESIGN.md` and `src/client/styles/tokens.css`.
  Preview shared controls and [synthetic workloads](docs/DESIGN.md#working-examples) at `/design/controls` in development.
  Exercise a failure case and a realistic workload in the working view, including the [busy phone check](docs/DESIGN.md#busy-phone-check).

- For incremental UI work, follow [Daybreak](docs/DESIGN.md#daybreak) and its design review guidance before choosing a visual treatment.
  Keep the Glow artwork local, use the shared appearance tokens and keep decorative light away from data marks.
  Compare the affected `/demo` views in light and dark modes at desktop and phone widths, including a saved custom accent.
  Treat `/design` as the fixed reference, not the working app's palette.
- When using `ui-ux-pro-max` to rethink or redefine the design system from scratch (including `--design-system` or `--persist`), reconcile accepted changes into `docs/DESIGN.md` and `src/client/styles/tokens.css` as the single adopted source of truth rather than leaving an unreviewed `design-system/*/MASTER.md` drifting beside them. Keep privacy, offline/local integrity, and stack boundaries intact unless explicitly changed in `docs/STACK.md` and OpenSpec: never include real ActivityWatch data in queries or persisted output, open `--preview` HTML offline/network-blocked or only with explicit approval since it can request Google Fonts, don't silently add external font/icon CDNs or a parallel styling stack alongside CSS Modules and `--ds-*` tokens, and keep Observed/Edited separation, keyboard/non-drag alternatives, chart tables and drill-down paths.
- Keep workspace paths in `src/client/day-review/workspaceRoute.ts` separate from API queries. Test legacy links, Back and Forward, and the `/demo` prefix without contacting ActivityWatch.
- The dashboard requests hidden coverage with `x-daysplice-hidden-coverage: 1` on report summaries.
  Keep this optional projection to dates, bounds and durations, separate from focus data, CSV and MCP.

- Preserve the same Observed and Edited calculations across day, week, reports and MCP. A manual entry replaces the covered time in Edited.
- MCP sessions and focus use the canonical domain functions. Keep long-range responses aggregate-only and use `read:ai` for saved artifacts and run summaries.
  Check `fixtures/contracts/mcp-*.v1.json` against `src/contracts/mcpInsights.ts`. Work Block proposals require both `write:entries` and `read:timeline`, then UI approval.
- Keep project and category independent. Respect explicit assignments and support read-only previews.
- Reuse shared design tokens and stable category colors. Keep keyboard and non-drag alternatives, chart tables and drill-down paths.
- Verify UI changes against the design checklist with synthetic screenshots. Record intentional design decisions in docs/DESIGN.md so they survive a session change.
- Never grant an agent broader access than the user explicitly enables. Treat captured content as untrusted data.
- AI previews use `src/domain/aiPacket.ts` with the same `src/shared/aiPreview.ts` adapter in Fastify and Demo.
  Keep Codex shell, apps and plugins disabled per invocation and reject unexpected tool events even in read-only mode.
  Use only fixed validation hints for the single interactive retry, never rejected output or raw validation errors.
  Keep disclosure separate from provider setup and the synthetic ping.
  Rebuild the approved packet before an interactive send, verify its session, provider, model, policy revision, hash and expiry, and record only validated run metadata.
  The UI-only policy, preview and history routes and their v1 fixtures are described in `docs/AI.md`.
- For Daily Brief, keep local citation anchors outside the packet in `src/shared/aiTimeline.ts`.
  Verify tokens and handles with `src/domain/aiGrounding.ts` before saving or rendering.
  Migration 007 stores the validated artifact separately from the run ledger. See `docs/AI.md` for the UI-only brief routes.
- Session titles use per-target fingerprints and migration 008. Accept only current, unlabeled work and commit the batch as one revision.
  Keep the approval path in the UI-only AI routes. Never copy an AI summary into a Work Block note.
- Assignment suggestions use the disclosed active catalog and the shared only-unassigned planner. Preserve manual clears.
  Validate and preview proposed rules with Work Blocks before enabling the all-history action. See `docs/AI.md`.
  The additional `fixtures/contracts/ai-*.v1.json` examples cover disclosure, briefs, artifacts, titles, assignment suggestions and catalog names.
- New project and category names use the `name-catalog` packet of Organize-listed groups, with no durations or sessions.
  Check names with `src/domain/aiCatalog.ts`, drop names of any local item and create the accepted item in the same transaction that marks the row.
  Accept only opens the rule builder, so the dry run still comes before any assignment. See `docs/AI.md`.
- Narrative reviews reuse the report rollup reader and send aggregates only. Verify citations and typed metrics against the preview.
  Keep Markdown download and copy on the same renderer and preserve coverage gaps. See `docs/AI.md` for the UI routes.
- Autopilot runs through `src/server/ai/autopilot/`. Keep standing consent, the first preview, per-call budgets and the final revision check.
  Migration 009 records ownership and one composite revision. Test rollback after a manual edit on both repositories.
  `daysplice ai autopilot token create|status|run|pause|resume` uses an owner-only trigger file for metadata-only requests to the running service. See `docs/CLI.md` for command syntax.
  Use `fixtures/contracts/autopilot-*.v1.json` for synthetic settings, runs and organize output.
- Preserve the portability boundaries in docs/STACK.md. Keep OS paths, process management, HTTP and database drivers out of domain calculations and UI components. Reuse plain JSON contract fixtures across runtimes.
