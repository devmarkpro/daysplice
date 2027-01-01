# Local AI preview and approval

## Disclosure

Use the canonical timeline for the requested basis, clipped to calendar days in the reporting timezone.
Keep private slices separate, including when manual edits split a capture.
Suppress a shared window title if any part of that source is excluded.
Group the remaining evidence with `reviewSessions` and emit short handles and exact duration facts.
The packet contains no source IDs or device names.

Default to app names, site domains, block and entry labels, projects, categories and clock times.
Allow private notes only for an individual feature.
Keep titles, matched patterns and paths off initially.
Match exclusions before reducing a domain, so excluding one subdomain leaves its siblings available.
Omit wins over Private and each excluded millisecond counts in one duration bucket.

## Packet identity

The pure builder takes a domain resolver and a UTF-8 byte counter.
The shared runtime adapter uses the ICANN part of the public suffix list through `tldts`, `TextEncoder` and Web Crypto SHA-256.
This avoids maintaining a separate suffix list or hash implementation in the domain.
The budget defaults to 32 KiB and the token estimate is bytes divided by four, rounded up.
Drop titles, paths and patterns first, then combine short sessions into a remainder and cap tools at five, three or one.
If necessary, keep the longest sessions that fit and count other time in the remainder.

Store at most 64 single-use receipts per service in memory for ten minutes.
Each holds the query, UI session, model, provider, hash and expiry.
Rebuild using the saved query when verifying the receipt.
Preview and verification send no activity to a provider.

## Persistence

Migration `006_ai_policy_and_runs` uses the existing verified backup path.
The repository validates metadata with a strict schema before writing it.
Policy edits use an expected revision, so a stale tab cannot restore a wider policy.
A new revision clears remembered choices instead of trying to compare the meaning of two sets of exclusions.
Policy and history operations stay separate from timeline edits and Undo.
