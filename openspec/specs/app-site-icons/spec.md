# app-site-icons Specification

## Purpose

Resolve and cache real application and website icons server-side behind a strict public-domain and SSRF firewall, expose UI and CLI controls to toggle online fetching and refresh or clear the local cache, and render fixed-size dark-mode-legible icons with offline fallback across Day, Week, and Reports.

## Requirements

### Requirement: Public-domain privacy and SSRF firewall for icon fetching
Outbound icon fetches SHALL run strictly inside `src/server/icons/fetcher.ts` only when `icons.enabled` and `icons.fetchOnline` are `true`, allowing only public registrable domains and curated app domains. The fetcher SHALL reject URLs, private/internal/test/`.onion`/`.alt` hosts, IP literals, private DNS/redirect targets (using lookup-pinned connections inside a shared 5-second deadline), raw SVG, non-raster MIME or magic bytes, and payloads over 64 KiB.

#### Scenario: Blocking private hosts, SSRF targets, spoofed SVGs, and oversized payloads while fetching valid public icons
- **WHEN** icon resolution receives full URLs with paths/queries, `localhost`, `.local`/`.internal`/`.corp`/`.lan`/`.test`/`.onion` domains, IPv4/IPv6/RFC1918 addresses, a public domain resolving via DNS or redirect to a private IP, a raw `<svg>` spoofed as `image/png`, a >64 KiB response, a failing primary provider stream, or a valid public domain returning PNG/ICO/WebP bytes from a fake upstream
- **THEN** ineligible hosts make zero outbound requests, private DNS/redirect targets, SVGs, and >64 KiB payloads are rejected without caching, primary provider transport/stream errors fall back cleanly to the next configured provider, and valid raster icons pass magic-byte verification and return their sanitized raster MIME type

### Requirement: Bounded owner-only disk cache, loopback serving, and UI/CLI toggle and refresh
The service SHALL persist icons in an owner-only strict-LRU disk cache (`<dataDir>/icon-cache/`, max 500 entries / 25 MiB, 30-day TTL), serve loopback `/api/v1/icons/{site,app}/*` with `nosniff`, sandbox CSP, and `no-store`, and protect `/api/v1/icons/cache*` with UI-session and CSRF auth (`403` MCP). Disabling `icons.fetchOnline` via Settings or CLI SHALL halt outbound fetches immediately without restart.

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

### Requirement: Certificate trust for icon lookups
Outbound icon lookups SHALL verify provider certificates against Node's default roots together with the operating system's trusted roots.
They SHALL keep certificate verification on and fall back to Node's default roots when the system roots can't be read.

#### Scenario: Network that re-signs HTTPS with a system-trusted root
- **GIVEN** a provider whose certificate chains to a root that the operating system trusts and Node's bundled store does not
- **WHEN** Daysplice looks up a public website icon from that provider
- **THEN** the lookup succeeds and returns the verified raster icon

#### Scenario: Certificate that nothing trusts
- **GIVEN** a provider whose certificate chains to a root that neither Node nor the operating system trusts
- **WHEN** Daysplice looks up a public website icon from that provider
- **THEN** the lookup fails with the reason `untrusted-certificate` and no icon is cached

### Requirement: Record why an icon lookup failed
Each failed icon lookup SHALL record one reason: `untrusted-certificate`, `blocked-address`, `network`, `timeout`, `invalid-response` or `not-found`.
When two providers fail in different ways, the recorded reason SHALL be the first one in that order.

#### Scenario: Reasons for each kind of failure
- **WHEN** lookups fail because of a certificate error, a provider address in a private range, a refused connection, the 5-second deadline, an SVG or oversized payload, and an HTTP 404
- **THEN** they record `untrusted-certificate`, `blocked-address`, `network`, `timeout`, `invalid-response` and `not-found` respectively

#### Scenario: Two providers fail differently
- **GIVEN** the first provider answers 404 and the second fails certificate verification
- **WHEN** Daysplice looks up the icon with the automatic source
- **THEN** the lookup records `untrusted-certificate`

### Requirement: Show failed icon lookups
The icon cache status SHALL list the count of live misses for each reason without naming any site.
Settings and `daysplice icons status` SHALL show those counts, and Settings SHALL explain certificate and connection failures in plain words next to **Refresh icon cache**.

#### Scenario: Status counts
- **GIVEN** three live misses for untrusted certificates and one for a missing icon
- **WHEN** a person opens Settings or runs `daysplice icons status --json`
- **THEN** the status lists `untrusted-certificate` with count 3 and `not-found` with count 1, the counts add up to the negative entry count, and no domain appears in the status

#### Scenario: Settings explains a certificate failure
- **GIVEN** at least one live miss for an untrusted certificate
- **WHEN** a person opens Icons & privacy in Settings
- **THEN** the icon cache card says how many lookups failed and why, and a note explains that the network presented a certificate this computer doesn't trust and how to retry: install the root in the system store, restart Daysplice and choose **Refresh icon cache**

#### Scenario: Status without reasons
- **WHEN** a client parses an icon cache status without failure reasons, for example from an older service
- **THEN** it treats the list as empty and still shows the cache status

### Requirement: Retry windows for failed icon lookups
The miss cache SHALL keep `untrusted-certificate`, `network` and `timeout` misses for one hour and other misses for 24 hours.
A miss without a recorded reason SHALL be treated as expired.
A lookup that stops because icons or online fetching were turned off SHALL NOT be cached as a miss.

#### Scenario: Temporary failures retry within an hour
- **GIVEN** a lookup that failed with `timeout` and another that failed with `not-found`
- **WHEN** 61 minutes pass and both icons are requested again
- **THEN** the timed-out site is looked up again and the missing icon is served from the miss cache without a request

#### Scenario: Misses from an older version
- **GIVEN** a cache index written by an older version with a miss that has no reason
- **WHEN** the icon is requested
- **THEN** Daysplice looks it up again and records the new result with a reason

#### Scenario: Turning online fetching off during a lookup
- **GIVEN** a site icon lookup waiting on its provider
- **WHEN** the person turns `icons.fetchOnline` off before the provider answers, whether it then redirects, fails or returns 404
- **THEN** the lookup stops without writing a miss, and turning online fetching on again looks the site up straight away

### Requirement: Find macOS system app icons
On macOS the local app lookup SHALL also search `/System/Library/CoreServices` and `/System/Library/CoreServices/Applications`.
It SHALL list only the direct entries of each folder and never scan `/System` recursively.

#### Scenario: Finder
- **GIVEN** Finder is installed in `/System/Library/CoreServices`
- **WHEN** Day shows time in Finder
- **THEN** Finder's own icon appears instead of a letter tile

#### Scenario: A bundle in a nested folder
- **GIVEN** an app bundle inside a subfolder of a searched folder
- **WHEN** the lookup runs for its name
- **THEN** it is not found, and the lookup falls back as before

### Requirement: Quiet icon misses
The loopback icon endpoints SHALL answer a miss with `204 No Content` and the same `nosniff`, sandbox CSP and `no-store` headers as a hit.

#### Scenario: A tool without an icon
- **GIVEN** an app or site whose icon lookup failed
- **WHEN** a person opens a view that shows it
- **THEN** the browser console shows no error for that icon and the glyph appears
