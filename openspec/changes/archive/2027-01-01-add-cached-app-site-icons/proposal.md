# Change: Add cached app and website icons with online-fetch toggle, privacy/SSRF firewall, and cache refresh (#116)

## Why
Scanning Day Sessions, Day Intervals, Week, and Reports is much faster when recognizable websites and applications show their real icons rather than repeated monochrome glyphs. Resolving icons strictly server-side behind a public-domain & SSRF firewall, caching validated raster icons locally on disk, providing zero-network local OS / bundled fallbacks, and exposing on/off toggles plus explicit cache refresh in Settings and the CLI gives users crisp visual recognition without leaking internal hosts, URLs, or private browsing activity.

## What Changes
- **Pure domain icon policy (`src/domain/iconPolicy.ts`)**:
  - Public-domain eligibility validator (`normalizePublicIconHost`, `isEligiblePublicIconHost`) rejecting full URLs/paths/queries, private browsing, `localhost`, single-label hostnames, reserved/internal TLDs (`.local`, `.internal`, `.lan`, `.corp`, `.home`, `.arpa`, `.test`, `.example`, `.invalid`), and IP literals.
  - Pure IPv4/IPv6 private-range classifier (`isPrivateIpAddress`) for SSRF defense across DNS resolution and redirects.
  - App-key normalization (`normalizeAppIconKey`), curated well-known app-to-domain mapping (`CURATED_APP_ICON_DOMAINS`), and binary raster magic-byte verification (`detectAllowedRasterIconMime` allowing PNG, ICO, WebP only; rejecting raw SVG/HTML).
- **Versioned contracts & fixture (`src/contracts/icons.ts`, `fixtures/contracts/icon-cache-status.v1.json`)**:
  - Define `/api/v1/icons/site/:domain`, `/api/v1/icons/app/:appKey`, `/api/v1/icons/cache`, and `/api/v1/icons/cache/refresh` schemas and parsers.
- **Server icon subsystem (`src/server/icons/`, `src/server/routes/icons.ts`, `eslint.config.mjs`)**:
  - Dedicated outbound boundary (`src/server/icons/fetcher.ts`) allowlisted in ESLint and `.coderabbit.yaml` enforcing `fetchOnline`, HTTPS, DNS & redirect SSRF IP checks, 5s timeout, 64 KiB cap, raster `Content-Type` allowlist, and magic-byte verification.
  - Zero-network local macOS `.app` icon extractor (`src/server/icons/localApps.ts`, non-shell `sips`, safe graceful fallback on other OSes) and bounded owner-only LRU disk cache (`<dataDir>/icon-cache/`, max 500 entries / 25 MiB, 30-day TTL, 24h miss cache, monotonic `cacheVersion`).
  - Loopback image serving with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Cache-Control: no-store`, plus UI-session/CSRF-protected cache status, refresh, and clear routes (`403` for MCP tokens).
- **CLI `daysplice icons` commands (`src/cli/registry.ts`, `src/cli/commands/icons.ts`)**:
  - Add `daysplice icons status [--json]`, `daysplice icons refresh [--all | --domain <host> | --app <name>] [--json]`, and `daysplice icons clear [--json]` with registry-generated `zsh`/`bash`/`fish` completions.
- **Client `<ToolIcon>`, `IconsProvider`, Settings cache controls & Demo parity (`src/client/icons/`, `src/client/ui/ToolIcon.tsx`, `src/client/settings/SettingsView.tsx`)**:
  - Fixed-size `<ToolIcon>` with `alt=""`, dark-mode icon plate (`--ds-icon-plate`) for dark-logo legibility, cache-busting `?v=<cacheVersion>`, and instant fallback to `toolIdentity.ts` glyphs across Day Intervals, Day Sessions, Sidebar, Week Inspector, Reports Breakdown, and Horizon Apps & sites.
  - Settings **Icons & privacy** cache stats + **Refresh icon cache** + **Clear icon cache** actions; `/demo` renders bundled local icons with zero `/api/*` or external network requests.

## Out of Scope
- User-uploaded custom icon packs or per-project custom icons.
- Reading browser profile favicon SQLite databases or scraping authenticated intranet hosts.

## Impact
- Closes #116 and completes Milestone `10 · Settings & rich app/site icons`.
- Updates `eslint.config.mjs`, `.coderabbit.yaml`, `docs/STACK.md`, `docs/DESIGN.md`, `docs/CLI.md`, `README.md`, `AGENTS.md`, and `scripts/verify-sea.mjs`.
