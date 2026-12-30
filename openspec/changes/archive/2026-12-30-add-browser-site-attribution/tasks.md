# Tasks

## 1. Pure browser attribution domain and versioned contracts (#14)

- [x] 1.1 Create `src/domain/browserAttribution.ts` with cross-OS foreground browser process mapping, multi-profile `web.tab.current` bucket family detection, and strict URL sanitization (`sanitizeWebUrl` stripping credentials, queries, and fragments; rejecting private/non-web/missing URLs without inferring from titles).
- [x] 1.2 Extend `src/domain/reconstruct.ts`, `src/domain/editedTimeline.ts`, and `src/domain/format.ts` (`summarizeObservedApps`) to intersect optional web events with confirmed active foreground browser intervals on the same device using O((N+M+W) log(N+M+W)) deterministic sweep-line attribution without double counting, replacing browser attribution with `site` for covered slices.
- [x] 1.3 Extend `src/contracts/activityWatch.ts` and `src/contracts/intervalVectors.ts` with optional `webBucketIds` / `watchers.web`, minimized `webEvents`, and optional `site` / sanitized `url` (enforcing zero `?` or `#` leakage), add `fixtures/contracts/browser-attribution.v1.json`, and write contract + domain unit tests.

## 2. Read-only ActivityWatch adapter and route integration (#14)

- [x] 2.1 Extend `src/server/activitywatch/schemas.ts` and `src/server/activitywatch/adapter.ts` to discover optional `web.tab.current` buckets per device (including multiple profiles), perform bounded read-only chunked reads only when a window watcher is present, and apply edge data minimization (stripping queries/fragments/credentials/extra fields and clearing incognito URLs & titles).
- [x] 2.2 Wire `evidence.webEvents` through `src/server/routes/routeHelpers.ts` into `reconstructObservedTimeline` and add adapter + route integration tests covering overlapping tabs, duplicate events, multi-profile buckets, cross-device isolation, missing watchers, incognito fallback, and query/fragment stripping.

## 3. UI site display, privacy verification, and full checks (#14)

- [x] 3.1 Display attributed `site` labels alongside browser context on Day cards, Week blocks/inspector, and the sidebar attribution table while keeping sanitized `url` hidden inside expanded window details until explicitly revealed, and update `docs/DESIGN.md`, `AGENTS.md`, and `README.md`.
- [x] 3.2 Write client and Playwright E2E tests verifying attributed sites, incognito/missing fallback, zero double counting, collapsed URL privacy, and `GET`-only ActivityWatch traffic, then pass `npm run check`, Air review, and CodeRabbit review.
