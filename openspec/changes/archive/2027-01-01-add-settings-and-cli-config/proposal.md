# Change: Add unified Settings page (`/settings`) and CLI `config get/set/unset` commands (#115)

## Why
Daysplice settings are currently split across read-only `daysplice config show`, manual edits to `config.json`, and browser-only `localStorage` for Appearance. Upcoming cached app/website icons (#116) and local BYO-AI preferences (Milestone 09) need one consistent, discoverable Settings surface in the web UI paired with scriptable CLI `config get/set/unset` commands—while keeping secrets, MCP tokens, and startup-only security fields strictly isolated to owner-only `config.json` and the CLI.

## What Changes
- **Versioned settings contract (`src/contracts/settings.ts`, `fixtures/contracts/settings.v1.json`)**:
  - Define `SETTINGS_ENDPOINT_PATH` (`/api/v1/settings`), `ICON_SOURCES` (`auto`, `duckduckgo`, `google`), `DEFAULT_ICON_SETTINGS_V1` (`{ enabled: true, fetchOnline: true, source: "auto" }`), `appSettingsV1Schema`, strict `patchSettingsRequestV1Schema`, `settingsResponseV1Schema`, and allowlisted dot-path `CONFIG_SETTING_KEYS` (`reportingTimeZone`, `activityWatchUrl`, `icons.enabled`, `icons.fetchOnline`, `icons.source`).
- **Shared owner-only atomic config store (`src/server/configStore.ts`, `src/server/config.ts`)**:
  - Extract reusable symlink-safe, cross-process locked (`<configPath>.lock`), `0600` atomic `config.json` read/write helpers so `PATCH /api/v1/settings`, `daysplice config set/unset`, and `daysplice mcp token create --register` share one hardened persistence boundary.
  - Extend `localConfigFileSchema` and `ServerConfig` with `configPath` and `icons` (`overrides > env > config.json > defaults`) while preserving all existing fields (`reportingTimeZone`, `activityWatchUrl`, `activityWatchApiKey`, `mcpTokens`) untouched on every write.
- **Authenticated settings API (`src/server/routes/settings.ts`, `src/server/app.ts`)**:
  - Add `GET /api/v1/settings` and `PATCH /api/v1/settings` enforcing loopback `Host`, `Cache-Control: no-store`, same-origin loopback `Origin`, `405` method allowlist (`GET, HEAD, PATCH`), authenticated UI session (`401` anonymous, `403` for Bearer/MCP tokens), `preParsing` CSRF validation on `PATCH`, strict Zod schema rejecting sensitive/startup fields with `400`, and live synchronization with `config.json` edits.
- **CLI `config get / set / unset` & completions (`src/cli/registry.ts`, `src/cli/commands/config.ts`)**:
  - Add `daysplice config get <key> [--json]`, `daysplice config set <key> <value> [--json]`, and `daysplice config unset <key> [--json]` in the single declarative registry so `zsh`, `bash`, and `fish` completions automatically include subcommands and valid setting keys.
  - Validate keys strictly against `CONFIG_SETTING_KEYS`, reject secret/unknown keys and invalid values (non-IANA timezone, non-loopback ActivityWatch URL, non-boolean, invalid icon source) with exit code `2`, preserve `0600` permissions without printing secrets/hashes, and include `icons` in `daysplice config show`.
- **Unified Settings workspace view (`/settings`, `/demo/settings`) (`src/client/settings/SettingsView.tsx`, `src/client/day-review/workspaceRoute.ts`, `DayReview.tsx`, `CalendarNavigation.tsx`, `useDayReview.ts`, `demoClient.ts`)**:
  - Add `"settings"` to workspace routing (`/settings`, `/demo/settings`, legacy `/?view=settings`) preserving `device`, `basis`, `project`, `category`, active date, and Back/Forward history without contacting ActivityWatch.
  - Add **Settings** in workspace tools (desktop masthead + phone `More` menu) opening sectioned Daybreak cards: **Appearance** (live-synced with `AppearanceContext` / `localStorage`), **Icons & privacy** (persisted via `/api/v1/settings` with dirty-draft protection and `DiscardDialog` on leave/Back), **Data & storage** (secret-free resolved paths, `0600` permission status, and read-only startup settings), and **AI & MCP** (read-only status/readiness summary).
  - `/demo/settings` runs fully in-memory with zero `/api/*` requests.

## Out of Scope
- Exposing or editing MCP token secrets, ActivityWatch API keys, bootstrap secrets, bind host/port, or custom executable paths from the web UI.
- Online icon fetching, local icon disk cache, and `<ToolIcon>` rendering (implemented in #116).
- AI provider configuration and disclosure policy controls (Milestone 09).

## Impact
- Closes #115 (`10 · Settings & rich app/site icons` milestone).
- Unblocks #116 (cached app and website icons with online-fetch toggle and cache refresh) and provides the shared Settings home for Milestone 09.
- Updates `docs/CLI.md`, `docs/DESIGN.md`, `README.md`, `AGENTS.md`, and `scripts/verify-sea.mjs`.
