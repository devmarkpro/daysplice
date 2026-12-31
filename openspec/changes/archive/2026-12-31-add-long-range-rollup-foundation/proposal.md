# Proposal: Add long-range rollup foundation and horizon navigation (#64)

## Why

`/api/v1/activity`, `/api/v1/timeline`, `/api/v1/edits/timeline`, `/api/v1/reports/summary`, and `/api/v1/mcp/*` intentionally cap raw minute-level reads at 14 days (336 hours). Supporting Monthly (#65), Quarterly (#66), Yearly (#67), and Custom (#68) horizons up to 366 days requires shared calendar-accurate horizon bounds, a bounded privacy-safe rollup contract and chunked server aggregation strategy, deterministic multi-month/year synthetic Demo data, and shared horizon navigation with URL state—without slowing down the UI, flooding ActivityWatch, or caching raw private window titles, URLs, or notes on disk.

## What changes

1. **Pure domain horizon bounds and rollup engine (`src/domain/horizons.ts`, `src/domain/longRangeRollup.ts`)**:
   - Add pure ES2024 `Intl`-based calendar bounds for Month (`YYYY-MM`), Quarter (`YYYY-Q1`–`YYYY-Q4`), Year (`YYYY`, 365/366 leap years), and Custom (`[startDate, endDate]`, 1–366 local calendar days) in the configured reporting IANA timezone, handling 23h/25h DST transitions and midnight DST transitions cleanly without Node or DOM dependencies.
   - Add period stepping, ISO week-key calculation across year boundaries, horizon formatting, and adaptive bucket granularity selection (`day` / `week` / `month`).
   - Add pure `extractDailyRollupFactsFromChunk` and `assembleLongRangeRollup` operating on the exact same `reconstructObservedTimeline`, `reconstructEditedTimeline`, and `resolveSpanAttribution` pipeline used by Day, Week, and Reports—preserving Observed/Edited separation, non-double-counted website attribution, exact millisecond conservation across `totals`, `byCategory`, `byProject`, `byAttribution` + `otherAttribution`, `byDay`, `byWeek`, and `byMonth`, and explicit per-day coverage honesty (`complete`, `partial`, `empty`, `missing-watcher`).
2. **Versioned rollup contract and fixture (`src/contracts/rollups.ts`, `fixtures/contracts/rollup-summary.v1.json`)**:
   - Define `GET /api/v1/reports/rollup` query and response v1 schemas with strict Zod mathematical conservation checks across every dimension and bucket, bounded top attributions (`<= 50`) plus explicit `otherAttribution` remainder, and bounded coalesced incomplete ranges.
3. **Chunked server aggregation and privacy-safe in-memory daily cache (`src/server/rollupCache.ts`, `src/server/routes/reports.ts`, `src/server/config.ts`)**:
   - Read uncached local-calendar-day runs in bounded <=7-day chunks through the single read-only `ActivityWatchAdapter`, discarding raw events immediately after extracting title-free, URL-free, note-free per-day aggregate cells so peak memory stays bounded to one chunk.
   - Cache completed non-partial past days in a bounded process-local in-memory LRU cache keyed by `(deviceId, reportingTimeZone, localDate)` and validated against `revision`, `bucketFingerprint`, and TTL—never written to SQLite/disk, never caching today/future or partial days, and always checking ActivityWatch reachability via `discoverDevices` first.
   - Enforce an explicit per-request chunk budget (`maxChunksPerRequest`) that records unread chunks as explicit `request-budget-exceeded` incomplete ranges instead of flooding ActivityWatch, while keeping the 14-day (336-hour) raw-event cap intact on all minute-level endpoints.
4. **Shared client horizon navigation, URL paths, Demo synthetic year, and foundation summary view**:
   - Extend `DayspliceClient.getRollupSummary`, `workspaceRoute.ts`, `useWorkspaceHistory.ts`, `useDayReview.ts`, and `DayReview.tsx` to support `day`, `week`, `month`, `quarter`, `year`, `custom`, and `reports` paths (including `/demo/...` and legacy query normalization) while preserving device, reporting timezone, `Edited | Observed` basis, project, and category filters across switches, Back/Forward, and drill-down.
   - Extend `demoClient.ts` with deterministic multi-month/full-year 2026 synthetic activity (keeping `2026-03-09..2026-03-15` verbatim from `dense-week.v1.json`, including its empty Sunday `2026-03-15`, and preserving empty comparison dates `2026-03-02..2026-03-08` and `2026-03-16`) with zero network traffic.
   - Render a clean, accessible `HorizonRollupFoundation` summary and drill-down workspace for `month`, `quarter`, `year`, and `custom` ready to be specialized by #65–#68.

## Capabilities

### New Capabilities

- `long-range-rollups`: Pure calendar-horizon bounds, privacy-safe bounded long-range rollup contract, chunked server aggregation with in-memory revision-invalidated daily aggregate caching, and multi-month/year synthetic Demo parity.

### Modified Capabilities

- `review-workspace`: Extend shared workspace path navigation, history restoration, and responsive masthead controls across `day`, `week`, `month`, `quarter`, `year`, `custom`, and `reports` while preserving filters and drill-down state.

## Out of scope

- Specialized horizon visualizations (Month calendar grid in #65, Quarter 3-month/13-week trend charts in #66, Year 52-week annual heatmap in #67, and Custom presets/adaptive charts in #68), which build directly on this foundation.
- Changes to the 14-day (336-hour) raw-event cap on `/api/v1/activity`, `/api/v1/timeline`, `/api/v1/edits/timeline`, `/api/v1/reports/summary`, or `/api/v1/mcp/*`.
