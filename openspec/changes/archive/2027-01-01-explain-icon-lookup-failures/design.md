## Context

See proposal.md for the motivation.
`src/server/icons/fetcher.ts` is the only module that makes outbound icon requests.
It pins each connection to validated public addresses and returns `null` for every kind of failure.
`src/server/icons/service.ts` turns that `null` into a miss entry in the disk cache, and the cache keeps every miss for 24 hours.
Node 26 exposes the operating system's trusted roots through `tls.getCACertificates("system")`.

## Goals / Non-Goals

**Goals**

- Fetch icons wherever the person's browser can, without a new setting or launch flag.
- Tell the person why icons are missing in words they can act on.
- Keep every existing SSRF, size and format check unchanged.

**Non-Goals**

- Trusting certificates that the operating system does not trust, or turning certificate checks off.
- Proxy configuration through `HTTPS_PROXY`.
  The pinned connection goes straight to the provider, and a proxy setting would be a separate change.
- Showing which sites failed.
  The status keeps counts only, so Settings and the CLI never list visited domains.

## Decisions

### Merge the system roots into the icon requests only

The fetcher builds one TLS secure context from Node's default roots plus the system roots, deduplicated, and passes it to each HTTPS request without a pooled socket.
The default list already includes `NODE_EXTRA_CA_CERTS`, so that variable keeps working.
Node caches the system store for the life of the process, so a root installed while Daysplice runs takes effect after a restart, and the Settings note says so.
OpenSSL skips a system root it can't parse and keeps the others.
Starting Node with `--use-system-ca` would do the same for the whole process, but it needs a change to every launcher (`npm start`, the `bin` entry and the SEA build) and affects code that never asked for it.
Calling `tls.setDefaultCACertificates` has the same process-wide reach.
If the system list can't be read, the fetcher falls back to Node's defaults and behaves as before.

Browsers already trust the system store, so this adds no trust the person's machine does not already grant.
Certificate verification stays on.

### One failure reason per lookup

The fetcher returns a fetched icon, a failure with a reason, or a cancellation.
The reasons are `untrusted-certificate`, `blocked-address`, `network`, `timeout`, `invalid-response` and `not-found`.
TLS verification errors (self-signed chain, unknown issuer, expired or mismatched certificate) map to `untrusted-certificate`.
A provider address that resolves to a private range maps to `blocked-address`.
An HTTP 404 or 410 maps to `not-found`, and any other status, content type, format or size problem maps to `invalid-response`.

With two providers, a lookup can fail in two ways.
The reported reason is the first one in the order above, because a certificate or connection problem is something the person can fix, while `not-found` usually means the site has no icon.

### Retry temporary failures sooner

Certificate, connection and timeout failures stay in the cache for one hour.
Blocked addresses, invalid responses and missing icons keep the 24-hour window.
A laptop that was offline for a minute no longer shows glyphs for the rest of the day, and sites without an icon still don't cause a request on every page load.

A miss written by an older version has no reason.
The cache treats it as expired, so each of those sites is looked up once more after the upgrade and then gets a reason.

### Cancelled lookups are not failures

A lookup stops when online fetching or icons are turned off while it runs.
That includes a provider that answers after the switch, because its answer says nothing about the site.
The service returns a miss without writing a cache entry, so turning online fetching back on retries straight away.

### Counts in the status contract

`IconCacheStatusResponseV1` gains `failedLookups`, a list of `{ reason, count }` for reasons with at least one live miss, in the order above.
The counts add up to `negativeEntryCount`.
The field defaults to an empty list when it is missing, so a client can still read the status of an older running service.

### Settings wording

The cache card adds one line with the total and the reasons, for example "34 failed lookups: 30 untrusted certificate, 4 not found".
An untrusted certificate shows a persistent note that names the most likely cause on a managed network and its fix: install the network's root certificate in the system store, restart Daysplice, then choose **Refresh icon cache**.
The same reason covers expired and mismatched certificates, so the note frames the root as a condition ("If your organization inspects HTTPS traffic"), and the CLI docs mention the other causes.
Connection and timeout failures show a shorter note that Daysplice retries within an hour.
A site without an icon is normal, so `not-found` gets no note.

## Risks / Trade-offs

- Risk: an administrator-installed root can intercept icon requests.
- Mitigation: the same root already intercepts the person's browser, the request carries only a public domain, and the response still passes the raster magic-byte and size checks.
- Risk: reading the system store is slow on some machines.
- Mitigation: it happens once per process, on the first online lookup, and never on startup.
- Risk: an older Daysplice reading the same data directory can't parse the new miss reason and starts with an empty icon cache.
- Mitigation: the icon cache only holds copies of public icons, so the older version fetches them again. Downgrades are not otherwise supported.

## Testing

A test helper creates a self-signed root and server certificate in memory for `127.0.0.1`.
A TLS upstream using that certificate fails with `untrusted-certificate` under Node's defaults and succeeds when the fetcher is given the root as a system certificate.
Fake HTTP upstreams cover the other reasons, the one-hour and 24-hour windows, older misses and cancellation.
