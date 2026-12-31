# long-range-rollups Specification

## Purpose

Provide pure calendar-accurate horizon bounds, a versioned bounded long-range rollup contract up to 366 days, chunked read-only server aggregation with privacy-safe process-local daily caching, and multi-month/year synthetic Demo parity so Monthly, Quarterly, Yearly, and Custom views share exact Observed and Edited totals without violating privacy or ActivityWatch request limits.

## ADDED Requirements

### Requirement: Pure calendar-accurate horizon bounds across DST and leap years
The domain layer SHALL compute exact half-open UTC bounds `[start, end)` in the configured IANA reporting timezone for Month (`YYYY-MM`), Quarter (`YYYY-Q1`–`YYYY-Q4`), Year (`YYYY`, including 365-day and 366-day leap years), and Custom (`[startDate, endDate]`, 1 to 366 inclusive local calendar days) without Node or DOM dependencies, handling 23-hour spring-forward, 25-hour fall-back, and midnight DST transitions cleanly.

#### Scenario: Resolving Month, Quarter, Year, and Custom bounds across leap years and DST transitions
- **WHEN** horizon bounds are resolved for leap-year February (`2024-02`), standard February (`2026-02`), leap-year `2024` vs `2026`, DST transition months/quarters in `America/New_York`, `Europe/Amsterdam`, and `America/Havana`, or Custom ranges up to 366 calendar days
- **THEN** each range starts at the exact local midnight of `startDate`, ends at the exact local midnight following `endDate`, counts exact inclusive calendar days independent of 23-hour or 25-hour DST durations, clamps month/quarter/year stepping cleanly, and rejects inverted or >366-day custom ranges

### Requirement: Privacy-safe versioned long-range rollup contract with exact reconciliation
Daysplice SHALL expose `GET /api/v1/reports/rollup` returning a versioned `RollupSummaryResponseV1` with reconciled totals, coverage, category/project shares, bounded top attributions plus `otherAttribution`, and daily/weekly/monthly buckets. Observed and Edited totals SHALL stay strictly separate, foreground websites SHALL not double count browser apps, and private titles, full URLs, notes, entry labels, and rule patterns SHALL be omitted.

#### Scenario: Exact Observed and Edited parity, attribution rules, and multi-granularity conservation
- **WHEN** a client requests a Month, Quarter, Year, or Custom rollup in `edited` or `observed` basis with optional project or category filters (including `__unassigned__`)
- **THEN** `totals`, `byCategory`, `byProject`, `byAttribution` + `otherAttribution`, `byDay`, `byWeek`, and `byMonth` each conserve exact `filteredActiveMs` matching summed single-day and single-week calculations, foreground websites credit only their sanitized host without double counting browser apps, manual entries replace covered time in Edited only and appear under `Unattributed` when without an app, Observed has zero `manualEntryMs` and `hiddenMs`, and no raw titles, query/fragment URLs, notes, or rule patterns appear in the payload

### Requirement: Bounded chunked upstream aggregation and revision-invalidated process-local daily cache
The server SHALL aggregate long-range rollups through the single read-only `ActivityWatchAdapter` in bounded <=7-day chunks against one read-only repository snapshot, enforce an explicit chunk budget with `request-budget-exceeded` partial coverage, preserve 14-day caps on minute-level routes, and cache only non-sensitive completed past days strictly in process memory invalidated on revision, watcher, or TTL changes.

#### Scenario: Chunked reads, cache reuse and invalidation, partial coverage honesty, and preserved 14-day caps
- **WHEN** a multi-month or full-year rollup is requested against a local ActivityWatch upstream, followed by basis/filter/sub-range queries, a timeline edit or rule change, an ActivityWatch outage, or a tightened chunk budget
- **THEN** initial uncached reads execute in bounded <=7-day chunks without creating or writing SQLite files, subsequent filter/basis/sub-range reads reuse cached completed past days with zero extra event reads while still verifying ActivityWatch reachability, any edit/rule/undo revision bump immediately invalidates cached days, today and incomplete days are never cached, chunk-budget exhaustion marks affected days `partial` with `truncated: true` instead of silently reporting zero, and `/api/v1/activity`, `/api/v1/timeline`, `/api/v1/edits/timeline`, and `/api/v1/reports/summary` continue rejecting ranges over 14 days (336 hours)

### Requirement: Deterministic multi-month and full-year synthetic Demo parity
Synthetic Demo mode SHALL support Month, Quarter, Year, and Custom rollups across a full synthetic calendar year with zero network or ActivityWatch traffic, reconciling identically with Demo Day, Week, and Reports views and reflecting Demo edits, overrides, and rule changes immediately while preserving existing `dense-week.v1.json` fixtures and comparison empty dates.

#### Scenario: Exploring full-year Demo rollups and drilling down without network requests
- **WHEN** a person switches between Month, Quarter, Year, Custom, Week, and Day in `/demo` (including after creating a manual entry or applying a filter)
- **THEN** zero HTTP requests are sent to `/api/*` or ActivityWatch, daily rollup buckets match Demo Day and Week totals to the exact millisecond, Demo edits update Edited rollups while leaving Observed unchanged, and `2026-03-09..2026-03-15` plus existing empty dates remain unchanged
