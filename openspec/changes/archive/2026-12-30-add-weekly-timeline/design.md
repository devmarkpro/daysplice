# Design

## Context

Daysplice has shipped `day-review` and `timeline-editing` (`openspec/specs/day-review/spec.md`, `openspec/specs/timeline-editing/spec.md`). The server's `GET /api/v1/edits/timeline` endpoint and `demoClient` already support `half-open-range` queries up to 14 days (well above a 7-day 167–169h DST week) with bounded chunking, boundary stitching, and atomic `revision` / `canUndo` snapshots. The design showcase (`/design`, `src/client/design/Timeline.tsx`) already defines the visual language for the aligned 7-day shared time grid with sticky column headers and a sticky left time ruler.

## Goals / Non-Goals

- **Goals:** Reuse one pure Observed + Edited interval calculation so every local day column in Week matches Day view to the exact millisecond; compute weekly totals from exact summed milliseconds across the seven local days; distinguish overnight continuations from separate entries both visually and programmatically; keep date headers and time ruler visible while scrolling horizontally or vertically; preserve scroll position, selected interval, and view controls (`Edited`/`Observed`, device, mode) when switching Day ↔ Week; handle spring-forward (23h) and fall-back (25h repeated hour) DST weeks honestly; prepare clean foundations for cross-date drag/resize (#12).
- **Non-Goals:** Multi-device week merging, project/category assignment rules (Milestone 04), analytical charts/heatmaps (Milestone 05), or MCP write approval flows (Milestone 06).

## Decisions

1. **ISO Monday–Sunday local week in canonical `reportingTimeZone` (`src/domain/weeklyTimeline.ts`):**
   - `getLocalWeekDates(anchorIsoDate)` deterministically returns the seven consecutive calendar dates `[Mon..Sun]` containing `anchorIsoDate` using pure UTC calendar math (never machine-local timezone).
   - `getLocalWeekRange(anchorIsoDate, reportingTimeZone)` builds seven `LocalDayRange` entries via `getLocalDayRange` so spring-forward days are exact 23h intervals, fall-back days are exact 25h intervals, and the week's `[start, end)` half-open instant range spans `[Monday 00:00, next Monday 00:00)` in `reportingTimeZone`.
2. **Single atomic 7-day fetch sliced cleanly into 7 local days:**
   - Week view fetches one `GET /api/v1/edits/timeline` `half-open-range` snapshot for `[weekStart, weekEnd)` through `DayspliceClient`. This avoids 7 separate round-trips and guarantees all seven columns share one consistent `revision` and `canUndo` state.
   - Pure domain `sliceWeeklyEditedTimeline(...)` slices the returned Observed and Edited spans at each `LocalDayRange` midnight boundary, clipping `start`/`end`, recomputing `durationMs`, clipping observed `sources`, setting `continuesBefore`/`continuesAfter`, assigning a stable `continuationGroupId` shared by all day-slices of one underlying span/entry, and computing exact per-day `ObservedTimelineTotals` and `EditedTimelineTotals` plus exact summed weekly totals.
   - Because `reconstructObservedTimeline` and `reconstructEditedTimeline` operate on exact half-open UTC instants and never fabricate spans for empty days, slicing at local midnights agrees with single-day `local-day` queries to the exact millisecond.
3. **Overnight continuation identity vs. separate entries:**
   - Every sliced block in Week carries `continuesBefore`, `continuesAfter`, and `continuationGroupId`:
     - Manual/correction entries use `entry:${entryId}` across all day slices they span.
     - Observed active/idle/unknown/hidden spans spanning local midnight share an unclipped-span `continuationGroupId` (`active:${originalStart}:${originalEnd}:${app}`, `hidden:${hiddenSpanId}`, etc.).
   - Separate entries that happen to touch midnight (`23:30–24:00` and `00:00–00:30` next day) have `continuesBefore: false, continuesAfter: false` and distinct `entryId` / `continuationGroupId` values.
   - Selecting any slice of an overnight continuation highlights all linked slices in the week grid (`data-continuation-selected="true"`) and renders flat continuation edges plus explicit continuation badges (`"Continues →"` / `"← Continued"`).
4. **Shared aligned time grid with DST-safe slot keys (`buildWeeklyTimeGrid`):**
   - Collects unique local time-of-day boundary keys across all seven days' visible spans (compressing long empty overnight gaps while letting short blocks grow to fit their labels, matching `/design`).
   - On fall-back DST days, repeated local times (`01:00–02:00`) carry an explicit occurrence marker (`"earlier"` vs `"later"`) in their slot key and label (`01:00 (earlier)` / `01:00 (later)`) so two distinct hours never collapse onto the same grid row.
   - On spring-forward DST days, nonexistent `02:00–03:00` wall times simply have no blocks on the transition day while other days' `02:xx` blocks still align cleanly without shifting elapsed durations.
5. **Preserved continuity between Day and Week:**
   - Switching between `Day` and `Week` carries `selectedDate`, `viewBasis` (`Edited` / `Observed`), `deviceId`, `mode` (`live` / `demo`), and `selectedSpanId` (matched by `entryId` for manual/correction entries or `(kind, start, end, app)` for captured spans).
   - Each view (`day`, `week`) maintains its own saved scroll position (`{ top, left }`) in memory; returning to a view restores its prior scroll position until the selection changes, and changing the selection scrolls the newly selected block cleanly into view (matching `docs/DESIGN.md` and `/design` behavior).
   - Private window titles and entry notes stay absent from the DOM in the Week grid and in the Selected Interval Inspector until the person explicitly expands details.
6. **Cross-date move and resize gestures (#12, next task):**
   - Built on the same `TimelineGestureTarget` and `EntryEditorPanel` primitives so dragging across columns or across midnight previews both affected dates, preserves exact elapsed duration across DST transitions, explains nonexistent/ambiguous DST wall times, refreshes both Week and Day cleanly, and supports single-step atomic Undo.

## Risks / Trade-offs

- **7-day range request budget on ultra-dense ActivityWatch databases:** Default ActivityWatch adapter config allows 64 requests per bucket with 6h chunks (~30 requests for a 7-day range); if a dense bucket saturates and bisects beyond budget, `truncated: true` and `incompleteRanges` surface honestly in the Week partial-coverage banner and unknown spans without fabricating active time.
- **No new HTTP contract version required for #11:** Reusing `GET /api/v1/edits/timeline` `half-open-range` preserves 100% v1.0 contract compatibility across clients and alternative runtimes while keeping all weekly slicing logic in pure portable `src/domain/weeklyTimeline.ts`.
