# Tasks: Cached app and website icons (#116)

## 1. Pure Domain Policy, Contracts & Fixtures
- [x] 1.1 Create `src/domain/iconPolicy.ts` (`normalizePublicIconHost`, `isEligiblePublicIconHost`, `normalizeAppIconKey`, `CURATED_APP_ICON_DOMAINS`, `isPrivateIpAddress`, `detectAllowedRasterIconMime`) and export from `src/domain/index.ts`, with thorough unit tests in `tests/domain/iconPolicy.test.ts`.
- [x] 1.2 Create `src/contracts/icons.ts` (`ICON_*` paths, cache status, refresh request/response, clear response schemas & parsers), export from `src/contracts/index.ts`, and add `fixtures/contracts/icon-cache-status.v1.json` + `tests/contracts/icons.contract.test.ts`.

## 2. Server Icon Fetcher, Local OS Extractor, Disk Cache & Routes
- [x] 2.1 Update `eslint.config.mjs` and `.coderabbit.yaml` to allowlist `src/server/icons/fetcher.ts` for outbound icon HTTP fetches with strict privacy/SSRF rules, and validate `.coderabbit.yaml` with `coderabbit config validate --agent`.
- [x] 2.2 Implement `src/server/icons/fetcher.ts` (HTTPS, DNS & redirect SSRF defense, 5s timeout, 64 KiB cap, raster MIME + magic-byte check), `src/server/icons/localApps.ts` (zero-network macOS `.app` icon extraction via non-shell `sips`), `src/server/icons/cache.ts` (owner-only LRU `<dataDir>/icon-cache/`, 500 entries / 25 MiB, 30d/24h TTL, `cacheVersion`), and `src/server/icons/service.ts` (`IconService` with in-flight dedup).
- [x] 2.3 Implement `src/server/routes/icons.ts` and wire into `src/server/routes/index.ts` and `src/server/app.ts` (`getAllowedApiMethods`, `CreateAppOptions.iconService`).
- [x] 2.4 Add `tests/server/icons.routes.test.ts` testing privacy/SSRF firewall (URLs, private TLDs, IP literals, private DNS/redirects, raw SVG, >64 KiB), `nosniff`/sandbox CSP/`no-store` headers, LRU eviction & restart persistence, `fetchOnline=false` zero-outbound guarantee, refresh/clear `cacheVersion` bump, UI-session/CSRF auth, and MCP `403` rejection.

## 3. CLI `daysplice icons` Subcommands & Completions
- [x] 3.1 Register `icons status`, `icons refresh` (`--all`, `--domain`, `--app`), and `icons clear` in `src/cli/registry.ts`, dispatch in `src/cli/run.ts`, and implement `src/cli/commands/icons.ts`.
- [x] 3.2 Add tests in `tests/cli/icons.test.ts` and update `tests/cli/completions.test.ts` verifying `icons status|refresh|clear --json`, invalid/private `--domain` exit `2`, `config set icons.fetchOnline false` integration, and `zsh`/`bash`/`fish` completions.

## 4. Client `<ToolIcon>`, `IconsProvider`, Settings Cache Controls & Demo Parity
- [x] 4.1 Extend `src/client/api/client.ts`, `src/client/api/httpTransport.ts`, `src/client/day-review/demoClient.ts`, and `src/client/day-review/useDayReview.ts` with `getIconCacheStatus`, `refreshIconCache`, and `clearIconCache`.
- [x] 4.2 Create `src/client/icons/IconsContext.tsx`, `src/client/icons/bundledIcons.tsx`, and `src/client/ui/ToolIcon.tsx` (+ `ToolIcon.module.css` and `--ds-icon-plate` token in `src/client/styles/tokens.css`).
- [x] 4.3 Wire `<ToolIcon>` across `TimelineCardList.tsx`, `SessionReview.tsx`, `DaySummarySidebar.tsx`, `WeekTimelineGrid.tsx`, `ReportsWorkspace.tsx`, and `HorizonRollupShared.tsx`, and add live cache status, **Refresh icon cache**, and **Clear icon cache** controls to `SettingsView.tsx`.
- [x] 4.4 Add UI unit tests (`tests/client/toolIcon.ui.test.tsx`, `tests/client/settings.ui.test.tsx`) and Playwright E2E coverage (`e2e/icons.spec.ts`) covering live fake-upstream fetch + cache refresh + toggle off, Demo zero-network bundled icons, and `1440px`/`1024px`/`390px` light/dark/custom-accent layouts.

## 5. Documentation, SEA Verification, Review & Merge
- [x] 5.1 Update `docs/DESIGN.md`, `docs/STACK.md`, `docs/CLI.md`, `README.md`, `AGENTS.md`, and `scripts/verify-sea.mjs` (exercising `daysplice icons status|refresh|clear --json` and `/api/v1/icons/cache` with zero Node on `PATH`).
- [x] 5.2 Run full `npm run check`, `npm run build:sea && npm run verify:sea`, independent `air/reviewer` + local CodeRabbit review, address findings, archive the OpenSpec change, push PR, verify green CI, and merge.
