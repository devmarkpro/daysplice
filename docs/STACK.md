# Technology decisions

Daysplice runs locally for one person. Keep one npm package with a browser client, a local service and a pure domain layer. Add dependencies when their first feature lands. The foundation skeleton installs React, Vite, Fastify, Zod, Vitest, Playwright, ESLint, TypeScript and OpenSpec; persistence, query, chart and MCP packages stay deferred until their milestones.

| Area | Choice | Reason |
| --- | --- | --- |
| Foundation | Node.js 26 LTS (`26.15.0`), npm (`11.21.3`), strict TypeScript (`~6.0.3`) | One language for domain, web, local API and agent tools. TypeScript is held at `~6.0.3` because `typescript-eslint` 8.79 supports versions below `6.1`. |
| UI | React, Vite, CSS Modules and CSS custom properties | Direct control of dense timeline interactions, layout and shared design tokens. No server rendering required. |
| Server state | TanStack Query | Key reads by range, zone, device and filters. Invalidate affected ranges after edits. Keep gesture previews local. |
| Local API | Fastify and Zod | Serve the built UI and narrow API from one loopback origin. Validate inputs and watcher responses at the boundary. |
| Time | Pure ES2024 `Intl` IANA boundary helpers matching `Temporal` semantics | Distinguish local calendar arithmetic from elapsed durations while keeping `src/domain/` zero-dependency across runtimes; verified directly against native Node 26 `Temporal` across DST and midnight-DST transitions before adding drag controls. |
| Persistence | Built-in `node:sqlite` (`DatabaseSync` and `backup`) behind `TimelineStorageRepository` (`src/server/storage/`) | Local ACID transactions, monotonic revisions, atomic undo, owner-only files (`0600`/`0700`), and verified online pre-migration backups with zero native C++ addon ABI rebuilds across macOS, Windows, and Linux; paired with an in-memory twin for contract-parity tests. See [desktop portability review](DESKTOP-PORTABILITY.md). |
| Reports | Apache ECharts (`echarts/core` imported by chart type, dynamically lazy-loaded) + React accessible tables | Prototyped in #17 with `BarChart`, `GridComponent`, `TooltipComponent`, and `CanvasRenderer` in an isolated async Vite chunk (<500 kB), reading shared tokens from `src/client/styles/tokens.css`, disabling animation under `prefers-reduced-motion`, collapsing dense tails into expandable `Other`, and pairing every chart with a keyboard-accessible semantic `<table>` synced to chart highlights and supporting-interval drill-down. Ready for #18–#21 charts. |
| Agents | MCP TypeScript SDK over local stdio | Reuse the dashboard service contract. Avoid a second database writer and a public listener. |
| Packaging | Node 26 Single Executable Application (`node --build-sea`) + Vite single-file CJS bundle | Zero-Node standalone CLI/server/MCP executables with `dist/client` embedded in-memory via `node:sea` (~142 MB per OS/arch target, zero extra runtime dependencies, built-in `node:sqlite` preserved). Full Tauri desktop + bundled ActivityWatch stays a separate future milestone. |
| Verification | ESLint, Vitest, Playwright and GitHub Actions | Test calculations independently of the UI, exercise gestures and check visual changes against synthetic fixtures. |
| Workflow | GitHub Issues and Projects, OpenSpec | GitHub tracks delivery. OpenSpec captures agreed behavior and verification scenarios. |

## Boundaries to preserve

- The browser talks to Fastify. Only the ActivityWatch adapter (`src/server/activitywatch/adapter.ts`) reads configured local buckets, and only the bounded icon fetcher (`src/server/icons/fetcher.ts`) may perform configurable server-side HTTPS icon lookups when `icons.enabled` and `icons.fetchOnline` are `true` (default `true`, toggleable off in Settings or `daysplice config set icons.fetchOnline false`; enforced by ESLint, strictly limited to eligible public registrable domains and curated app domains, with lookup-pinned DNS/redirect SSRF IP validation, shared 5s deadline, 64 KiB cap, raster magic-byte checks rejecting raw SVG, and owner-only `<dataDir>/icon-cache/` strict-LRU disk caching). Read any required ActivityWatch key from server-only local configuration. Read the reporting zone at startup from owner-only local configuration outside version control, defaulting to the service machine’s timezone. User configuration takes priority over browser suggestions. Pass it to the pure calculation. Runtime icon preferences (`icons.enabled`, `icons.fetchOnline`, `icons.source`) and icon cache refresh/clear actions are exposed on authenticated UI-session endpoints (`/api/v1/settings`, `/api/v1/icons/cache*`, blocked for MCP tokens). Validate host and origin, restrict upstream paths and methods, omit sensitive payloads and requested icon hostnames from logs and avoid persistent caches of raw history.
- Normalize watcher data into half-open intervals [start, end). Keep absolute timestamps and a single saved reporting timezone. Clip to consecutive local midnights. Use a single calculation for overlap, gaps, manual corrections and reports. Retain minimal source references and define behavior for changed or missing evidence before persisting corrections.
- Keep timeline blocks as accessible DOM elements. Use pointer capture and a shared command for keyboard and pointer edits. Prototype cross-day scrolling and resize handles before choosing a drag library.
- UI and MCP call the same validated commands in Fastify. The separate stdio process uses a scoped local token and reports an unavailable service clearly. Only Fastify opens SQLite. Require human approval in the dashboard for agent edits. Require explicit access to sensitive fields. Default agent access to read-only. Prevent replay or stale previews from silently changing user data.
- Use synthetic demo data with no watcher traffic. Test the adapter against a fake upstream, including bounded reads, authentication failures, clipped events, data spanning midnight, idle conflicts and server outages.

## Approval and privacy

Browser mutations and approvals require a separate authenticated UI session. Reject an MCP token on these routes even with a matching Origin. Bind each user confirmation to a single preview, revision and expiry. Only the person can grant tool scopes and sensitive-field access. Captured titles, URLs, notes and rule patterns stay redacted by default. These checks cover browser and MCP boundaries. They cannot isolate another process with full access to the same OS account.

## Desktop options

**Required from issue 1.** Keep React behind a typed client with a versioned JSON contract. Enforce import boundaries so interval calculations and rule evaluation have no Node, DOM, Fastify or database dependencies. Use plain JSON fixtures with expected outputs to test a replacement runtime. Inject port, service location, data directory and lifecycle. Keep app startup and shutdown separate from HTTP routes. Isolate SQL and migrations behind a repository interface. The browser never opens SQLite or manages watchers.

**Decision after day review.** Reviewed in [docs/DESKTOP-PORTABILITY.md](DESKTOP-PORTABILITY.md) (#7), with transport, data-directory, and adapter/service-restart boundary checks in `tests/boundaries/desktop-portability.test.tsx`. **Decision: continue local web delivery and defer desktop shell selection and installer packaging** while preserving clean boundaries for both Electron and Tauri. Evaluate built-in `node:sqlite` behind a repository interface first in #8 before taking on a native C++ SQLite addon.

| Candidate | What carries over | What to verify |
| --- | --- | --- |
| [Electron](https://www.electronjs.org/docs/latest/tutorial/process-model) | React, the Node service and domain logic | Package size, memory, process isolation and [native SQLite module builds](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules/). |
| [Tauri with Rust](https://v2.tauri.app/develop/sidecar/) | React, JSON contracts and test vectors | Compare a packaged Node service against porting selected services to Rust. Test system webviews, timeline gestures, charts and per-architecture binaries. |

[ActivityWatch documents an experimental Tauri distribution](https://docs.activitywatch.net/en/latest/getting-started.html) embedding its Rust server. Treat it as a reference. A server alone does not capture window and idle activity. Compare supervising unmodified components with embedding the server. Check existing installs, consent, login items, capture status, port conflicts, permissions, browser extensions, Wayland support, signing, updates, rollback, uninstall and MCP operation while the window is closed. Review the licenses, source availability and notice requirements of every redistributed component before shipping.

## Deferred decisions

Decide category-rule matching syntax and focus metrics in their own proposals. Defer cloud storage, model providers and desktop packaging.
