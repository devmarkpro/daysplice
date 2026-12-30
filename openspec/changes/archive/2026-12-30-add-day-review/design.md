# Design

## Context

The repo currently contains planning tools. Assume one person running ActivityWatch and the dashboard on the same machine. See [the proposal](proposal.md).

## Goals / Non-Goals

Make every displayed minute traceable to an event. Keep the time calculation independent of React, storage and network access. Exclude cloud hosting, account management and background capture.

## Decisions

1. Use one npm package with strict TypeScript, React, Vite and CSS modules. Align cards to a time ruler and render them as a semantic list with keyboard-accessible disclosures. A dedicated client hook keyed by mode, client, device, and date handles device/date fetches, cancellation, and retry for read-only day review; TanStack Query stays deferred until editing introduces cross-view mutation invalidation. A local app has little use for SSR. Keep the first view small enough to avoid a calendar framework.
2. Serve static assets and a narrow JSON API through Fastify on loopback. Proxy only dashboard routes during development. Validate host and origin, reject cross-origin reads, disable caching of activity responses and omit payloads from logs. A direct browser client would depend on ActivityWatch's origin settings and need another persistence path later.
3. Discover buckets by type and device via the [ActivityWatch API](https://docs.activitywatch.net/en/latest/api.html). Restrict upstream requests to fixed local endpoints. Validate responses with Zod. Use bounded time ranges. Test truncation, edge clipping, authentication errors and overlap against a fake server. Never assume a cursor or use a clipped start as the source identity. Include sessions in progress at midnight.
4. Use absolute instants and half-open intervals. Derive both midnights in the saved IANA reporting zone with pure ES2024 `Intl.DateTimeFormat` boundary resolution matching `Temporal.PlainDate.toZonedDateTime(timeZone)` semantics (verified against native Node 26 `Temporal` in tests so `src/domain/` stays zero-dependency without a browser polyfill). Read the zone from owner-only service settings at startup, defaulting to the service machine’s timezone. Reuse it across clients. Clip, sort and partition on event boundaries. Idle wins conflicts, missing status is unknown, and the most recently started window owns overlaps. Merge contiguous active spans by app, retaining source references. Sum elapsed time before display rounding.
5. Provide synthetic inputs through the same normalization path. Use Vitest for interval and API contracts and Playwright for the demo workflow. Keep live data out of CI.

## Risks / Trade-offs

- A missing idle watcher leaves active totals uncertain. Show the missing source and retain window details for inspection.
- App names cannot identify projects reliably. Keep card labels factual and let people assign projects in the entry workflow later.
- Window titles can expose private work. Collapse details initially, render as plain text and avoid persisting raw events.
- A local service adds a process. Ship the built client and API behind one start command.

## Open Questions

How often do users switch devices within a day? Validate single-device review before designing merged timelines.
