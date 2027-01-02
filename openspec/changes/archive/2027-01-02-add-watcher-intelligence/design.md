## Context

Watchers can share a client name and report events of different shapes.
An instant observation can describe a file without measuring a second of work.

## Goals / Non-Goals

Make eligible context useful by default, with no watcher-specific adapters.
Leave active time, aggregate-only reviews, catalog naming and private event inspection independent.

## Decisions

Identify a stream locally by its device, bucket, client and type.
Discover nested paths across multiple events and use sparse overrides rather than freezing a list of known fields.
Use the canonical visible capture intervals, not the full wall-clock span of a session, for matching.
Include bounded context only after allocating the normal packet so it cannot crowd out the work itself.
Bind remembered decisions to the selected fields as well as the policy revision.
Keep older scheduled permissions narrow and describe the scope of new standing consent.

## Risks / Trade-offs

Captured values are untrusted and can include private text.
Apply the existing exclusions, sanitize values, remove identities and show the actual packet before sending.
If a read fails, keep the original activity usable and disclose the gap.
