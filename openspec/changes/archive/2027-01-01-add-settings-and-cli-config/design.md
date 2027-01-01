# Design: Unified Settings page and CLI `config get/set/unset` (#115)

## Key Decisions

### 1. Single source of truth & precedence (`config.json` + env + defaults)
- Runtime user preferences (`icons.enabled`, `icons.fetchOnline`, `icons.source`) and startup config (`reportingTimeZone`, `activityWatchUrl`) share owner-only `config.json` (`<dataDir>/config.json` or explicit `--config` / `DAYSPLICE_CONFIG_PATH`).
- Precedence at startup matches existing `ServerConfig` conventions:
  1. Explicit programmatic overrides / CLI flags
  2. Environment variables (`DAYSPLICE_TIMEZONE`, `DAYSPLICE_AW_URL`, `DAYSPLICE_ICONS_ENABLED`, `DAYSPLICE_ICONS_FETCH_ONLINE`, `DAYSPLICE_ICONS_SOURCE`)
  3. Owner-only `config.json`
  4. Built-in defaults (`icons: { enabled: true, fetchOnline: true, source: "auto" }`, system IANA timezone, `http://127.0.0.1:5600`)
- After startup, `createSettingsStore` (in `src/server/settingsStore.ts`) reads `icons` from `config.json` whenever the file's `mtimeMs`/`size` changes (falling back cleanly to the startup-resolved `config.icons` when `config.json` is absent or omits a field). That way both `PATCH /api/v1/settings` and `daysplice config set icons.fetchOnline false` stay immediately synchronized without restarting `daysplice serve`, and saved preferences survive server restarts.
- Startup-only fields (`host`, `port`, `reportingTimeZone`, `activityWatchUrl`, `hasActivityWatchApiKey`, `mcpTokenCount`, `mcpProposalTtlMs`) are surfaced strictly read-only in `GET /api/v1/settings` and can never be modified by the browser.

### 2. Shared hardened `config.json` persistence (`src/server/configStore.ts`)
- Moving `ensureSafeParentDirectory`, `writeNewOwnerOnlyFile`, `withConfigFileLock`, and atomic temp-file-plus-rename `commitOwnerOnlyConfigFile` from `src/cli/tokenProvisioning.ts` into `src/server/configStore.ts` satisfies ESLint layer boundaries (`src/cli/` may import `src/server/`, never the reverse) and guarantees identical security invariants across:
  - `daysplice mcp token create --register`
  - `daysplice config set` / `daysplice config unset`
  - `PATCH /api/v1/settings`
- Every mutation acquires `<configPath>.lock` (`O_CREAT | O_EXCL | O_NOFOLLOW`), rejects symlinked ancestors or files, rejects non-owner or group/world-readable `config.json` on POSIX (`mode & 0o077 !== 0`), parses via `localConfigFileSchema` to preserve unknown-free existing keys including `activityWatchApiKey` and `mcpTokens`, re-validates the merged object, and replaces `config.json` atomically via a `0600` fsynced temp file.

### 3. Strict security & redaction boundary
- `GET /api/v1/settings` exposes local paths and non-secret metadata, so it requires an authenticated UI session cookie (`401` anonymous) and explicitly rejects Bearer/MCP tokens (`403`), matching `GET /api/v1/edits/proposals`.
- `PATCH /api/v1/settings` runs `uiSessions.verifyMutationRequest(request)` in `preParsing` before JSON parsing, requires same-origin loopback `Origin` and `x-daysplice-csrf`, rejects MCP tokens with `403`, and uses `z.strictObject` (`patchSettingsRequestV1Schema`) so any attempt to write `mcpTokens`, `activityWatchApiKey`, `uiBootstrapSecret`, `host`, `port`, `reportingTimeZone`, `activityWatchUrl`, or executable paths fails with `400 invalid-request`.
- `daysplice config get / set / unset` strictly allowlist `CONFIG_SETTING_KEYS` in `src/cli/registry.ts` (`positionals[0].enumValues`), so secret keys (`activityWatchApiKey`, `mcpTokens`) are rejected with exit code `2` and never read, printed, or overwritten.

### 4. Workspace routing, ActivityWatch independence, and dirty-draft protection
- Adding `"settings"` to `TimelineRangeView` integrates `/settings` and `/demo/settings` (plus legacy `/?view=settings` and `/demo?view=settings`) directly into `workspaceRoute.ts` and `useWorkspaceHistory.ts`:
  - Canonical path is `/settings` or `/demo/settings` (no date segment), preserving `device`, `basis`, `project`, and `category` query params.
  - `CalendarNavigation` remembers the last review range (`day`, `week`, `month`, `quarter`, `year`, `custom`) separately from `"reports"` and `"settings"` so clicking **Review** or **← Back to review** restores the exact prior view, date, device, and filters.
  - `/settings` does **not** depend on ActivityWatch reachability and never triggers ActivityWatch reads, so users can always inspect paths or toggle appearance/icon privacy even when ActivityWatch is offline.
  - Placement in `.mastheadTools` shows icon + label above `1120px`, compact icon at `761px–1120px`, and moves inside the phone `More` menu at `<= 760px`, keeping phone Day height and the `< 320px` busy-phone check completely intact.
  - Unsaved changes in **Icons & privacy** set a dirty flag guarded by `DiscardDialog` (**Keep editing** focused first) on in-app navigation and browser `popstate` Back/Forward.

### 5. Appearance stays instant and flicker-free
- The **Appearance** section inside `/settings` edits `AppearanceContext` directly (persisting to `daysplice.appearance.v1` in `localStorage` so `/assets/appearance-boot.js` continues applying theme/surface/density/accent before React renders, staying 100% in sync with the quick masthead Appearance dialog).
