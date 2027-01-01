# Design: Atomic batch session & multi-interval Project/Category assignment (#88)

## Focus Browser-Flicker Continuity Fix (`src/domain/reviewContinuity.ts`)

Previously, `browserFallbacks()` gated suppression on `isUnassignedApp(item)` (`categoryId === null && projectId === null`). Bulk-assigning a session containing 1ms bare-browser flickers (`Google Chrome` adjacent to `site` with `viaApp === "Google Chrome"`) would immediately break suppression and inflate Focus context-switch counts.

`browserFallbacks()` now checks evidence only: `item.kind === "active" && item.attributionKind === "app"`, summed over contiguous/seam-linked slices of the same bare app up to `1000ms` total, linked to an adjacent site whose `viaApp === head.label`. Project and category assignment no longer flips whether a 1ms browser flicker counts as a distinct task.

## Pure Selection Planner & Evidence Fingerprints (`src/domain/selectionPlanner.ts`)

Given any set of selected spans (`EditedTimelineSpan[]`) and optional clip bounds `[clipStartMs, clipEndMs)` (used for Week 30-minute slots):
1. Sort by `startMs`, clip to optional bounds, and partition into:
   - `activeRuns`: adjacent `active` spans merged across exact boundaries AND 1ms watcher seams (`isWatcherSeam`) into minimal half-open `[start, end)` intervals (preserving exact `activeMs` without counting 1ms seams as active time).
   - `unchangedIdleMs`, `unchangedUnknownMs`, `unchangedHiddenMs`, `unchangedCount`: non-active spans explicitly left untouched.
   - `entries`: unique `manual-entry` items (`entryId`, `label`, `projectId`, `categoryId`, `durationMs`, `extendsBeyondBounds`).
2. Compute `FieldSelectionSummary` for both `project` and `category` across active captures (plus optional included entries):
   - `state: "unassigned" | "uniform" | "mixed"`
   - `uniformValue: string | null`, `unassignedCount`, `totalCount`, and top breakdown entries.
3. `buildBatchAssignRequest(plan, intent)`:
   - For each field (`project` / `category`), supports `"keep"` (omitted), `"set-all"` (`{ mode: "manual", value }`), `"only-unassigned"` (applies `{ mode: "manual", value }` ONLY to merged runs of currently unassigned active captures — never mutating already-assigned captures, with UI explaining that current rule matches stay fixed via range bounds), and `"reset-automatic"` (`{ mode: "automatic" }`).
   - Optionally includes `entryUpdates` for selected/opted-in saved entries (`"reset-automatic"` applies `{ mode: "automatic" }` to captured active runs only and leaves saved entries untouched, since saved entries are not rule-evaluated).
4. `computeEvidenceFingerprint(spans)`:
   - Deterministic `{ captureCount, activeMs, firstStart, lastEnd, digest }` over active source events (FNV-1a 64-bit hex digest of sorted `bucketId\0eventId\0originalStart\0originalEnd`), without copying private titles or URLs. Used for deterministic UI draft tracking in #88 and prepared for persistent block evidence checks in #89; #88 field-override requests keep bounded `sourceAnchors` (`<= 64` per range and `<= 1024` total across a batch).

## Atomic Batch Endpoint (`POST /api/v1/edits/batch-assign`)

- Contract (`src/contracts/edits.ts`):
  ```ts
  batchAssignRequestV1Schema = {
    deviceId: string,
    ranges: Array<{ start: iso, end: iso, project?: FieldOverrideActionV1, category?: FieldOverrideActionV1, sourceAnchors?: SourceAnchorRequestV1[] }> (max 200),
    entryUpdates?: Array<{ entryId: string, projectId?: string | null, categoryId?: string | null }> (max 200),
    expectedRevision?: number,
  }
  ```
- Execution (`executeBatchAssign` in `src/server/storage/mutationEngine.ts`):
  - Validates `expectedRevision`, verifies referenced projects/categories exist, verifies every `entryId` belongs to `deviceId`, and runs `planSpanFieldOverrideMutation` sequentially across `ranges` in memory against the rolling device override set.
  - Persists all override deletions/upserts and entry updates inside ONE SQLite transaction and appends ONE `RevisionSnapshot` (`operation: "batch-assign"`), so **Undo** restores every affected override and entry atomically.
  - Enforces authenticated UI session + CSRF + loopback origin identically to other `/api/v1/edits/*` routes.

## UI Surfaces

1. **Day Sessions (`SessionReview.tsx`)**:
   - Each active captured session exposes a clean session-level assignment toolbar inside the chapter (and accessible from the summary header / expanded panel) with Project & Category selectors, mixed-field indicator, optional **"Only unassigned (N of M)"** scope toggle when mixed, **Apply**, and **Reset to auto**.
   - Inside expanded `<Members>`, consecutive `<1s` active captures (runs of `>= 3` sub-second captures) collapse visually into one expandable `"N quick switches · X.Ys"` disclosure row so 262-capture sessions stay scannable while every raw capture remains 1 click away.
2. **Week Overview (`SessionReview.tsx`)**:
   - The 30-minute slot drawer shows a compact **Assign this half hour** control (active runs clipped to the 30-minute slot), explicitly listing unchanged idle/unknown durations and offering opt-in checkboxes for any overlapping saved entries (noting they extend beyond the slot). Disabled/hidden on `Observed` basis.
3. **Day Intervals (`TimelineCardList.tsx`)**:
   - Each classifiable interval card gets a compact accessible selection checkbox (supporting Shift-click range selection) when in `Edited` mode, plus a sticky **Batch assign** bar showing `"N selected · M runs · Xm Ys active · idle unchanged · K entries"` with Project, Category, **Apply**, **Reset to auto**, and **Clear selection** controls.
