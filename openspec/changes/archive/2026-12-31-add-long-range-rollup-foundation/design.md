# Design: Long-range rollup foundation and horizon navigation (#64)

## Context

Daysplice calculates Observed and Edited timelines from half-open `[start, end)` intervals in one configured reporting IANA timezone. Raw minute-level endpoints cap reads at 14 days (336 hours) to keep ActivityWatch reads bounded and UI payloads responsive. Milestone 08 adds Month (28–31 days), Quarter (90–92 days), Year (365–366 days), and Custom (1–366 days) views.

## Goals / Non-Goals

- **Goals**:
  - Guarantee millisecond-exact Observed and Edited duration parity between long-range rollups and single-day / single-week calculations across DST transitions, leap years, overnight spans, manual entries, hidden spans, overrides, and assignment rules.
  - Keep raw private window titles, full URLs, saved notes, entry labels, and rule patterns completely absent from rollup responses and caches, and never write rollup caches to SQLite or disk.
  - Support Month, Quarter, Year, and Custom views from one versioned `GET /api/v1/reports/rollup` endpoint returning reconciled `totals`, `coverage`, `byCategory`, `byProject`, bounded `byAttribution` + `otherAttribution`, `byDay`, `byWeek`, and `byMonth` (with per-bucket category and project slices).
  - Keep all existing 14-day caps, loopback security policies, and read-only GET invariants untouched.
  - Extend shared workspace paths and navigation cleanly across desktop (`1440px`, `1024px`) and mobile/zoomed (`390px`, `195px`) viewports without horizontal overflow.
- **Non-Goals**:
  - Adding persistent SQLite rollup tables or background daemons.
  - Exposing raw interval lists or private details in long-range rollups (users drill down to Day/Week for minute-level inspection and editing).
  - Building specialized visual charts reserved for #65–#68.

## Decisions

### 1. Calendar-key API parameters resolved in server `reportingTimeZone`
`GET /api/v1/reports/rollup` accepts explicit calendar horizon keys (`horizon=month&month=YYYY-MM`, `horizon=quarter&quarter=YYYY-Qn`, `horizon=year&year=YYYY`, or `horizon=custom&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`) rather than raw UTC timestamps. The server resolves exact DST-aware half-open UTC bounds `[getLocalDayStartMs(startDate, tz), getLocalDayStartMs(addCalendarDays(endDate, 1), tz))` using the configured `reportingTimeZone`.

### 2. Chunked 7-day reads through the single read-only ActivityWatch adapter
Contiguous uncached local-date runs are partitioned into chunks of at most 7 local calendar days (`<= 175h`, dynamically capped by `adapterConfig.maxRangeMs`). At default `chunkDurationMs = 6h` and `maxRequestsPerBucket = 64`, each 7-day chunk uses 28 initial requests per bucket, leaving >50% headroom for adaptive bisection and boundary expansion (`resolveClippedBoundaries: true`). Peak memory holds at most one chunk of raw events; immediately after running `reconstructObservedTimeline` and `reconstructEditedTimeline` against a single synchronous SQLite snapshot (`revision`, `rules`, `entries`, `hiddenSpans`, `fieldOverrides`, `projects`, `categories`), raw events are distilled into compact per-day `DailyRollupFacts` and discarded.

### 3. Bounded process-local in-memory LRU cache of unfiltered privacy-safe daily cells
Each cached day stores only `(localDate, rangeDurationMs, watcherState, incompleteRanges, webIncompleteRanges, observed, edited)` where each basis holds `(idleMs, unknownMs, hiddenMs, cells)` and each cell holds `(entryKind, projectId, categoryId, attributionKind, attributionKey, attributionLabel, viaApps, durationMs)`.
- **Privacy**: Structurally omits window titles, full URLs, notes, entry labels, and rule patterns, and never leaves process memory.
- **Invalidation & freshness**:
  - Keyed by `(deviceId, reportingTimeZone, localDate)` and verified against `revision`, `bucketFingerprint`, and TTL (`10m` default, bounded to `800` entries).
  - Never caches `localDate >= todayLocalDate` (so live captures on today remain immediate).
  - Never caches days with `incompleteRanges.length > 0` or `webIncompleteRanges.length > 0` (so retries re-query ActivityWatch).
  - Every request performs one lightweight `discoverDevices` call first so offline/auth errors and watcher changes are detected immediately instead of served from stale cache.
- **Instant interactivity**: Toggling `Edited ↔ Observed`, filtering by project/category (including `__unassigned__`), or drilling Year → Quarter → Month reuses cached daily facts with zero ActivityWatch event reads.

### 4. Request-budget guardrail and honest coverage states
An explicit `maxChunksPerRequest` budget (default `60`, comfortably covering a 366-day leap year in 53 7-day chunks) prevents runaway upstream traffic when `maxRangeMs` is reduced or configured tightly. Any chunks beyond budget are not silently dropped as zero; they emit explicit `request-budget-exceeded` incomplete ranges, set `truncated: true`, mark affected days `coverageState: "partial"`, and preserve Edited manual entries.

### 5. Bounded top attributions with exact conservation
Long-range spans can accumulate hundreds of distinct website hostnames. `byAttribution` caps at 50 ranked rows (always retaining `Unattributed` when non-zero) and summarizes any tail in `otherAttribution` (`itemCount`, `durationMs`, `shareRatio`, `percent`) so `sum(byAttribution.durationMs) + otherAttribution.durationMs === totals.filteredActiveMs`.

### 6. Canonical workspace paths and deterministic Demo year
`workspaceRoute.ts` adds `/month/YYYY-MM`, `/quarter/YYYY-Qn`, `/year/YYYY`, and `/custom/YYYY-MM-DD/YYYY-MM-DD` (plus `/demo/...` and legacy query normalization) while keeping `device`, `basis`, `project`, and `category` in query parameters. `demoClient.ts` layers a deterministic 2026 synthetic activity generator around verbatim `dense-week.v1.json` (`2026-03-09..2026-03-15`, including its empty Sunday `2026-03-15`), preserving empty comparison dates (`2026-03-02..2026-03-08` and `2026-03-16`) so all existing tests stay exact while Month, Quarter, Year, and Custom Demo views and drill-downs share one consistent full-year dataset.

## Risks / Trade-offs

- **Cold 365-day read latency**: First uncached load of a full year issues up to 53 sequential 7-day adapter reads. Respecting response `AbortSignal` between chunks ensures fast cancellation when navigating away, and subsequent filter/basis/sub-horizon switches are instant via the in-memory daily cache.
- **Masthead width with 7 navigation items**: Adding `Month`, `Quarter`, `Year`, and `Custom` beside `Day`, `Week`, and `Reports` requires responsive spacing and wrapping below `960px`/`760px` so `1440px`, `1024px`, `961px`, `390px`, and `195px` viewports keep zero horizontal overflow and preserve the compact single-row desktop masthead.
