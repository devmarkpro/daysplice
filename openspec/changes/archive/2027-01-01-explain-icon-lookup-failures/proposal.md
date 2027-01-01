## Why

On a network that inspects HTTPS, website icons never load.
Node trusts only its bundled certificate roots, so it rejects the icon providers' certificates while the browser and curl accept them through the system store.
Each failure then stays in the miss cache for 24 hours, and Settings shows only how many icons are cached.
A person sees generic glyphs and has no way to find out why.
Issue #135 asks to fetch icons on these networks and to explain the failures that remain.

## What Changes

- Trust the system certificate store in addition to Node's bundled roots for icon lookups.
- Record why each lookup failed: untrusted certificate, blocked address, network, timeout, invalid response or not found.
- Show the failure counts in Settings and `daysplice icons status`, and explain certificate and connection failures with a way to retry.
- Retry certificate, connection and timeout failures after one hour, keep 24 hours for the others and retry misses cached by an older version once.
- Skip caching a lookup that stopped because online fetching was turned off.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-site-icons`: certificate trust for icon lookups, failure reasons in the cache status and shorter retry for temporary failures.

## Impact

Server, CLI and Settings.
The icon cache status contract gains a `failedLookups` list that defaults to empty, so a client still reads a status from an older service.
The cache index gains an optional failure reason per miss.
No new dependency, route or outbound destination.
