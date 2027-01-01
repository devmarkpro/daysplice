# app-site-icons Specification

## Purpose

Resolve and cache real application and website icons server-side behind a strict public-domain and SSRF firewall, expose UI and CLI controls to toggle online fetching and refresh or clear the local cache, and render fixed-size dark-mode-legible icons with offline fallback across Day, Week, and Reports.

## ADDED Requirements

### Requirement: Public-domain privacy and SSRF firewall for icon fetching
Outbound icon fetches SHALL run strictly inside `src/server/icons/fetcher.ts` only when `icons.enabled` and `icons.fetchOnline` are `true`, allowing only public registrable domains and curated app domains. The fetcher SHALL reject URLs, private/internal/test/`.onion`/`.alt` hosts, IP literals, private DNS/redirect targets (using lookup-pinned connections inside a shared 5-second deadline), raw SVG, non-raster MIME or magic bytes, and payloads over 64 KiB.

#### Scenario: Blocking private hosts, SSRF targets, spoofed SVGs, and oversized payloads while fetching valid public icons
- **WHEN** icon resolution receives full URLs with paths/queries, `localhost`, `.local`/`.internal`/`.corp`/`.lan`/`.test`/`.onion` domains, IPv4/IPv6/RFC1918 addresses, a public domain resolving via DNS or redirect to a private IP, a raw `<svg>` spoofed as `image/png`, a >64 KiB response, a failing primary provider stream, or a valid public domain returning PNG/ICO/WebP bytes from a fake upstream
- **THEN** ineligible hosts make zero outbound requests, private DNS/redirect targets, SVGs, and >64 KiB payloads are rejected without caching, primary provider transport/stream errors fall back cleanly to the next configured provider, and valid raster icons pass magic-byte verification and return their sanitized raster MIME type

### Requirement: Bounded owner-only disk cache, loopback serving, and UI/CLI toggle and refresh
The service SHALL persist icons in an owner-only strict-LRU disk cache (`<dataDir>/icon-cache/`, max 500 entries / 25 MiB, 30-day TTL, 24h miss cache), serve loopback `/api/v1/icons/{site,app}/*` with `nosniff`, sandbox CSP, and `no-store`, and protect `/api/v1/icons/cache*` with UI-session and CSRF auth (`403` MCP). Disabling `icons.fetchOnline` via Settings or CLI SHALL halt outbound fetches immediately without restart.

#### Scenario: Caching across restart, toggling fetchOnline off without restart, refreshing with cache-busting, and running CLI and SEA icon commands
- **WHEN** a user fetches a site icon through `/api/v1/icons/site/:domain`, restarts the service, toggles `icons.fetchOnline` to `false` via Settings or `daysplice config set icons.fetchOnline false` against a running server, and runs `daysplice icons status|refresh|clear --json` (including in zero-Node SEA verification)
- **THEN** cached icons serve from disk across restart with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Cache-Control: no-store`, disabling `fetchOnline` halts all upstream requests immediately without restart, refresh/clear increments `cacheVersion` and updates disk files cleanly, and `zsh`/`bash`/`fish` completions include `icons status|refresh|clear`

### Requirement: Failure recovery and concurrency safety for icon cache and preferences
Failed icon refreshes SHALL preserve existing valid cached icons, concurrent cache clears SHALL prevent older in-flight resolutions from repopulating the cleared cache, and cache or preference write failures SHALL surface actionable errors while preserving pending UI drafts and safe glyph fallbacks.

#### Scenario: Preserving valid icons on failed refresh, invalidating in-flight fetches on clear, and keeping pending drafts on save failure
- **WHEN** a cached site icon is refreshed while upstream fails, a cache clear runs while a delayed resolution is in flight, or a preference save / cache mutation fails
- **THEN** the previously cached valid icon remains available despite the failed refresh, the cleared cache stays empty after the stale resolution finishes, and failed UI saves retain pending drafts with retryable errors while icons continue falling back cleanly

### Requirement: Accessible `<ToolIcon>` rendering across views with dark-theme legibility and Demo zero-network parity
The web client SHALL render fixed-size `<ToolIcon>` marks (`alt=""`, zero layout shift, dark-theme backing plate for raster icons, graceful fallback to `toolIdentity.ts` glyphs) across Day, Week, and Reports pointing only to loopback `/api/v1/icons/*` in Live mode, and using bundled local icons with zero `/api/*` or external requests in `/demo`.

#### Scenario: Rendering icons across Live and Demo views, toggling icons off, and checking responsive light/dark contrast
- **WHEN** a person views Day Sessions, Day Intervals, Sidebar, Week, Reports Breakdown, and Settings in Live (with fake icon upstream) and `/demo` at `1440px`, `1024px`, and `390px` in light, dark, and custom-accent themes, refreshes the icon cache, and toggles `icons.enabled` off
- **THEN** Live `<img>` tags target only loopback `/api/v1/icons/*` with `?v=<cacheVersion>` and update immediately after cache refresh, toggling `icons.enabled` off reverts cleanly to `toolIdentity.ts` glyphs, dark-theme raster icons sit on a legible backing plate without broken images or horizontal overflow, and `/demo` makes zero `/api/*` or external network requests
