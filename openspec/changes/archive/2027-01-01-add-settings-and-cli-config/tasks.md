# Tasks: Unified Settings page and CLI `config get/set/unset` (#115)

## 1. Contracts & Fixtures
- [x] 1.1 Add `src/contracts/settings.ts` (endpoint path, `ICON_SOURCES`, `DEFAULT_ICON_SETTINGS_V1`, `CONFIG_SETTING_KEYS`, strict Zod schemas & parsers for `AppSettingsV1`, `PatchSettingsRequestV1`, and `SettingsResponseV1`) and export from `src/contracts/index.ts`.
- [x] 1.2 Add `fixtures/contracts/settings.v1.json` and `tests/contracts/settings.contract.test.ts` validating positive payloads and rejection of sensitive/unknown fields.

## 2. Server Config Store & Authenticated `/api/v1/settings` Routes
- [x] 2.1 Create `src/server/configStore.ts` housing shared symlink-safe, cross-process locked (`<configPath>.lock`), `0600` atomic `config.json` read/update/inspect helpers and reuse them from `src/cli/tokenProvisioning.ts`.
- [x] 2.2 Extend `src/server/config.ts` (`localConfigFileSchema`, `ServerConfig`, `resolveServerConfig`, `toPublicServerConfig`) with `configPath` and resolved `icons` settings (`overrides > env > config.json > defaults`).
- [x] 2.3 Create `src/server/settingsStore.ts` and `src/server/routes/settings.ts` implementing `GET /api/v1/settings` and `PATCH /api/v1/settings`, wire `SETTINGS_ENDPOINT_PATH` into `src/server/app.ts` (`getAllowedApiMethods`, `CreateAppOptions`, `registerApiRoutes`) and `src/server/routes/index.ts`.
- [x] 2.4 Add `tests/server/settings.routes.test.ts` verifying UI-session + CSRF + Origin + `405` + MCP `403` + `400` strict-field rejection, secret preservation/omission, live sync after external `config.json` edit, symlink/broad-permission safety, and restart persistence.

## 3. CLI `config get / set / unset` & Shell Completions
- [x] 3.1 Register `config get`, `config set`, and `config unset` with `CONFIG_SETTING_KEYS` positional enums in `src/cli/registry.ts` and dispatch in `src/cli/run.ts`.
- [x] 3.2 Implement `runConfigGetCommand`, `runConfigSetCommand`, and `runConfigUnsetCommand` (and surface `icons` in `runConfigShowCommand`) in `src/cli/commands/config.ts`, reusing `src/server/configStore.ts` and `src/cli/paths.ts`.
- [x] 3.3 Update/add tests in `tests/cli/commands.test.ts`, `tests/cli/parser.test.ts`, and `tests/cli/completions.test.ts` covering `config get/set/unset`, `--json`, secret-key rejection, invalid values, symlink/`0644` refusal, and `zsh`/`bash`/`fish` completion generation + syntax/runtime probes.

## 4. Client API, Routing & Unified Settings UI
- [x] 4.1 Extend `DayspliceClient` (`src/client/api/client.ts`), `src/client/api/httpTransport.ts`, and `demoClient.ts` with `getSettings` and `updateSettings` (strictly in-memory with zero `/api/*` requests in Demo).
- [x] 4.2 Extend `TimelineRangeView` / `workspaceRoute.ts` / `useWorkspaceHistory.ts` / `useDayReview.ts` / `CalendarNavigation.tsx` / `Icons.tsx` / `DayReview.tsx` for `/settings` and `/demo/settings` (preserving filters/device/date/previousReview, working even when ActivityWatch is offline, and guarding unsaved Settings drafts on in-app nav and browser Back).
- [x] 4.3 Create `src/client/settings/SettingsView.tsx` and `src/client/settings/SettingsView.module.css` (sections: **Appearance**, **Icons & privacy**, **Data & storage**, **AI & MCP**, composing shared `SegmentedControl.module.css`, using only `--ds-*` tokens) and register it in `tests/boundaries/daybreak-styles.test.ts`.
- [x] 4.4 Add unit/UI tests (`tests/client/workspaceRoute.test.ts`, `tests/client/settings.ui.test.tsx`, `tests/client/client.test.ts`, `tests/client/demoClient.test.ts`) and Playwright E2E coverage (`e2e/settings.spec.ts`) across `1440px`, `1024px`, `961px`, `390px`, `195px` in light, dark, and custom-accent themes, plus live restart persistence and Demo zero-network verification.

## 5. Documentation, SEA Verification & Final Checks
- [x] 5.1 Update `docs/CLI.md`, `docs/DESIGN.md`, `README.md`, `AGENTS.md`, and `scripts/verify-sea.mjs` (exercising `config set/get/unset` and `/api/v1/settings` in zero-Node SEA verification).
- [x] 5.2 Run full `npm run check`, `npm run build:sea && npm run verify:sea`, and `review-daysplice-change` (including local CodeRabbit review), fix any findings, then archive the OpenSpec change cleanly.
