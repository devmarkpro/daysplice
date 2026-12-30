# Proposal: Attribute active browser time to websites without double counting

## Why
People spend substantial confirmed active time in web browsers across documentation, code reviews, issue trackers, and research. Site-based classification rules (#15) and visual reports (#20, #21) need deterministic website attribution where optional ActivityWatch web watcher data exists, without ever double-counting browser and website time, attributing background tabs or idle time, guessing missing URLs, or retaining private query parameters, fragments, credentials, or incognito URLs.

## What Changes
- Add pure browser process-to-watcher mapping (`src/domain/browserAttribution.ts`) matching foreground browser processes across macOS, Windows, and Linux and multi-profile ActivityWatch `web.tab.current` buckets to canonical browser families (`chrome`, `chromium`, `firefox`, `brave`, `edge`, `safari`, `arc`, `vivaldi`, `opera`, `zen`, `orion`, `generic`).
- Add pure URL sanitization (`sanitizeWebUrl`) enforcing strict data minimization: only `http:` and `https:` URLs with valid hosts are accepted, credentials, query strings (`?...`), and fragments (`#...`) are stripped by default before matching or preview, private/incognito sessions and internal/file/missing URLs yield `null` (falling back to browser app time and never inferring URLs from window titles).
- Extend the read-only ActivityWatch adapter (`src/server/activitywatch/adapter.ts`) to discover optional `web.tab.current` buckets per device (including multiple profiles), read them only when a window watcher exists for that device using the same bounded chunking and `GET`-only loopback policy, and immediately minimize raw URLs and discard incognito URLs/titles at the adapter edge.
- Extend pure observed interval reconstruction (`src/domain/reconstruct.ts`), edited timeline coalescing (`src/domain/editedTimeline.ts`), and attribution summaries (`src/domain/format.ts`) so confirmed active browser intervals intersect with matching foreground-browser web events on the same device (resolving overlapping tabs and duplicates deterministically without double counting), replacing browser app attribution with the attributed `site` for covered slices while falling back to the browser app whenever a site is unavailable.
- Surface attributed site labels in Day/Week cards and sidebar attribution summaries while keeping sanitized URLs collapsed inside expanded window details until explicitly revealed.

## Impact
- **Domain (`src/domain/`)**: new `browserAttribution.ts`, extended `reconstruct.ts`, `editedTimeline.ts`, and `format.ts` (`summarizeObservedApps`).
- **Contracts (`src/contracts/`)**: optional `webBucketIds` / `watchers.web` on `DiscoveredDeviceV1`, optional `webEvents` on `DeviceActivityResponseV1`, optional `site` / `url` on active timeline spans and source references (enforcing no `?query` or `#fragment` in contract schemas), and versioned contract fixture `fixtures/contracts/browser-attribution.v1.json`.
- **Adapter (`src/server/activitywatch/`)**: optional read-only web bucket discovery, bounded chunked reads, and edge data minimization.
- **Client (`src/client/`)**: site display on attributed active blocks/cards/sidebar and collapsed sanitized URL display on explicit expansion.
- **Linked Issue**: #14
