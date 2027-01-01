## 1. Fetcher

- [x] 1.1 Verify provider certificates against Node's default roots plus the system roots, computed once, with a fallback to the defaults.
- [x] 1.2 Return a fetched icon, a failure with one reason or a cancellation, and pick the reason by priority across providers.
- [x] 1.3 Cover a TLS upstream signed by a root outside Node's bundled store and every failure reason in tests.

## 2. Cache and service

- [x] 2.1 Store the reason with each miss, keep temporary misses for one hour and treat misses without a reason as expired.
- [x] 2.2 Skip the miss entry for a cancelled lookup and pass the fetcher's reason through for site and curated app icons.
- [x] 2.3 Add `failedLookups` to the icon cache status contract, fixture and demo client.
- [x] 2.4 Cover the retry windows, older misses, cancellation and status counts in tests.

## 3. Settings and CLI

- [x] 3.1 Show the failure counts and the certificate and connection notes in the Settings icon cache card.
- [x] 3.2 Show the failure counts in `daysplice icons status`.
- [x] 3.3 Cover the Settings notes and the CLI output in tests, and add synthetic screenshots of the card in light at 1440 px and dark with a custom accent at 390 px.

## 4. Documentation

- [x] 4.1 Describe certificate trust and failure reasons in `docs/STACK.md`, `docs/CLI.md` and `docs/DESIGN.md`.
