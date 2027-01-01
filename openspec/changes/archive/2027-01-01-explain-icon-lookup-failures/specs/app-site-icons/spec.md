## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Bounded owner-only disk cache, loopback serving, and UI/CLI toggle and refresh
The service SHALL persist icons in an owner-only strict-LRU disk cache (`<dataDir>/icon-cache/`, max 500 entries / 25 MiB, 30-day TTL), serve loopback `/api/v1/icons/{site,app}/*` with `nosniff`, sandbox CSP, and `no-store`, and protect `/api/v1/icons/cache*` with UI-session and CSRF auth (`403` MCP). Disabling `icons.fetchOnline` via Settings or CLI SHALL halt outbound fetches immediately without restart.

#### Scenario: Caching across restart, toggling fetchOnline off without restart, refreshing with cache-busting, and running CLI and SEA icon commands
- **WHEN** a user fetches a site icon through `/api/v1/icons/site/:domain`, restarts the service, toggles `icons.fetchOnline` to `false` via Settings or `daysplice config set icons.fetchOnline false` against a running server, and runs `daysplice icons status|refresh|clear --json` (including in zero-Node SEA verification)
- **THEN** cached icons serve from disk across restart with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Cache-Control: no-store`, disabling `fetchOnline` halts all upstream requests immediately without restart, refresh/clear increments `cacheVersion` and updates disk files cleanly, and `zsh`/`bash`/`fish` completions include `icons status|refresh|clear`
