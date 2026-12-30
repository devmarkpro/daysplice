# Design: Browser-to-website attribution without double counting

## Key Decisions

1. **Cross-OS browser process and multi-profile bucket family mapping**
   - `detectBrowserFamilyFromApp(app)` normalizes foreground window app/process names across macOS (`Google Chrome`, `Safari`, `Firefox Developer Edition`, `Arc`, `Brave Browser`, `Microsoft Edge`), Windows (`chrome.exe`, `msedge.exe`, `firefox.exe`, `brave.exe`, `opera.exe`, `vivaldi.exe`, `arc.exe`, `zen.exe`), and Linux (`google-chrome`, `google-chrome-stable`, `chromium-browser`, `firefox-esr`, `org.mozilla.firefox`, `brave-browser`, `microsoft-edge`).
   - `detectBrowserFamilyFromBucket(bucketId, client)` extracts the browser family from standard and multi-profile `web.tab.current` bucket IDs and clients (e.g. `aw-watcher-web-chrome_<host>`, `aw-watcher-web-chrome-work_<host>`, `aw-watcher-web-firefox_profile2_<host>`).
   - A device keeps a sorted list of all its optional `web.tab.current` bucket IDs (`webBucketIds`), allowing multiple browsers and multiple profiles per browser on one device. Web-only hostnames without a window or AFK bucket are ignored so device discovery invariants stay intact.

2. **Strict edge + domain data minimization and private-session safety**
   - `sanitizeWebUrl(rawUrl)` accepts only `http:` and `https:` URLs with a non-empty hostname. It strips username, password, `?query`, and `#fragment` by default, lowercases scheme and hostname, removes default ports (`:80` / `:443`), caps length at 512 characters, and returns `{ site, url }` where `site` is the normalized host (with non-default port if present) and `url` is `scheme://host/path`.
   - Non-web schemes (`about:`, `chrome:`, `edge:`, `brave:`, `file:`, `chrome-extension:`, `moz-extension:`, `javascript:`, `data:`, `blob:`, `view-source:`), empty/missing URLs, and malformed strings return `null` — URLs are NEVER inferred from window titles.
   - Incognito/private web events (`data.incognito === true`) are stripped of their URL and title immediately in the ActivityWatch adapter (`site: null, url: null, incognito: true`), while preserving their `[start, end)` timestamp so an active private tab overrides any stale overlapping non-private tab and cleanly falls back to browser app time instead of misattributing private browsing.
   - Contract schemas reject any active span or source `url` containing `?` or `#` so query/fragment leakage fails validation at the wire boundary too.

3. **Exact confirmed-active intersection with zero double counting**
   - `reconstructObservedTimeline` runs an O((N + M + W) log(N + M + W)) sweep-line with per-browser-family priority heaps (`BinaryHeap`), using the exact same deterministic overlap tie-breaker as window events: most-recently-started wins, then later `originalEnd`, then lexicographically greater `eventId`.
   - Web events are consulted ONLY on slices that are **confirmed active (`not-afk`)** AND whose winning foreground window belongs to the **same device** and **matching browser family**. Background browser tabs when another app (or another browser) is in the foreground, idle (`afk`) intervals, and `missing-idle-status` unknown intervals are never attributed to a website.
   - Duplicate events (same `eventId` across chunks or identical overlapping timestamps) collapse deterministically into a single winning slice, so `totals.activeMs` is strictly invariant whether web watchers are present or missing.
   - Adjacent active spans coalesce only when `app` and `site` both match (and in Edited, matching `projectId`/`categoryId`/sources), keeping distinct sites as separate spans while preserving per-page sanitized `source.url` segments inside `span.sources`.
   - `summarizeObservedApps` groups by `span.site ?? span.app`, so an attributed site replaces the corresponding browser app duration for that interval and the sum of all breakdown items equals `totals.activeMs` exactly.

4. **Read-only access, failure behavior, and UI privacy**
   - All web bucket reads stay inside `src/server/activitywatch/adapter.ts` using strictly `GET` requests, loopback validation, response byte caps, and per-bucket chunk/request budgets.
   - Missing web watchers produce zero errors and fall back silently to browser app time. If a web bucket hits chunk/request limits or encounters a per-bucket read/schema error (other than request cancellation or ActivityWatch authentication errors), the usable window and AFK timeline is preserved, the affected range is recorded in the optional `webIncompleteRanges` extension (preserving the existing v1 `incompleteRanges[].watcher` discriminator of `"window" | "afk"`), and uncovered browser slices fall back to browser app time without turning confirmed active time into `unknown`.
   - This feature introduces no new write mutations or storage changes (undo is unaffected); sanitized URLs remain hidden inside expanded window details until a person explicitly expands a card or inspector section.
