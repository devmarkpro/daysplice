# Design: Captured Work Blocks (#89)

## Data Model & Precedence (`src/domain/workBlocks.ts`, `src/domain/editedTimeline.ts`)

`CapturedWorkBlock` represents a user-defined work session over captured activity without claiming uncovered time:

```ts
export interface CapturedWorkBlock {
  readonly id: string;
  readonly deviceId: string;
  readonly label: string; // "" allowed for unlabeled pinned blocks
  readonly note: string;  // private note, collapsed in UI & redacted in logs/MCP
  readonly start: string; // UTC ISO half-open [start, end)
  readonly end: string;
  readonly projectMode: "inherit" | "manual";
  readonly projectId: string | null;
  readonly categoryMode: "inherit" | "manual";
  readonly categoryId: string | null;
  readonly hidden: boolean;
  readonly evidenceFingerprint: EvidenceFingerprint | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
```

- **Device-scoped non-overlapping**: No two `CapturedWorkBlock` records on the same `deviceId` may overlap.
- **Orthogonal to claimed `entries`**: Claimed `SavedTimelineEntry` records may overlap or sit inside a `CapturedWorkBlock` (e.g. a 15-minute offline phone call inside a 2-hour captured Work Block) without splitting or deleting the block.
- **Exact precedence in `reconstructEditedTimeline()`**:
  1. `SavedTimelineEntry` (`manual-entry`, `manualEntryMs`)
  2. Explicit `HiddenTimelineSpan` (`hidden`, `hiddenMs`)
  3. Hidden `CapturedWorkBlock` (`block.hidden === true`): converts ONLY underlying `active` Observed slices into `hidden` spans (`hiddenSpanId: block.id`), leaving `idle` and `unknown` (including 1ms watcher seams) strictly untouched!
  4. Visible `CapturedWorkBlock` (`block.hidden === false`) + `SpanFieldOverride` + Rules for underlying `active` slices:
     - Project: `SpanFieldOverride` > `CapturedWorkBlock` (`projectMode === "manual"`) > Rule > Unassigned
     - Category: `SpanFieldOverride` > `CapturedWorkBlock` (`categoryMode === "manual"`) > Rule > Unassigned
     - Active slices retain `kind: "active"`, exact `app`/`site`/`url`/`sources`, optional `workBlockId: block.id`, and clear `assignmentExplanation` provenance (`"Assigned by Work Block ..."`).
     - `idle` and `unknown` slices inside a visible Work Block remain `idle` and `unknown` (never counted as active time).

## Drift Detection & Blocks-First Sessions (`src/domain/reviewSessions.ts`)

- `computeWorkBlockDriftStatus(block, observedSpans, rangeStartMs, rangeEndMs)` returns:
  - `"none"` when `block.evidenceFingerprint === null`,
  - `"outside-range"` when `[block.start, block.end)` extends outside the queried range (preventing false drift alerts on midnight-crossing blocks viewed on one day),
  - `"missing"` when 0 active captures remain inside the full block bounds (`"No captured activity remains"`),
  - `"changed"` when the live fingerprint digest differs (`"Activity changed since labeled"`),
  - `"matched"` otherwise.
- `reviewSessions(spans, localDate, filter, workBlocks, observedSpans, rangeBounds)` emits saved Work Blocks first as pinned chapters with stable `${block.id}:${localDate}` keys, midnight continuation markers (`continuesBefore` / `continuesAfter`), and drift status, while grouping unclaimed spans outside blocks with the existing heuristic rules.

## Storage, Migration `005_work_blocks`, and Atomic Undo

- SQLite migration `005_work_blocks` creates `work_blocks` (with `idx_work_blocks_device_time`) behind the existing verified pre-migration backup mechanism.
- `RevisionSnapshot` adds optional `beforeWorkBlocks` and `afterWorkBlocks`, reversed in `executeUndoLatest` via `reverseCollectionSnapshot` so every create, update, pin, delete, split, merge, convert-to-entry, and legacy correction repair reverts atomically in one Undo.
- Whole-block field updates support `clearIntervalOverrides: { project?: boolean; category?: boolean }` to atomically trim/clear overlapping `SpanFieldOverride` exceptions on that field in the same revision.
- `POST /api/v1/edits/batch-assign` accepts optional `pinWorkBlock` so quick-assigning a suggested Day Session (even with `Only unassigned`) pins it atomically in one revision.
- Safe repair (`POST /api/v1/edits/work-blocks/repair-corrections`) converts only legacy `kind === "correction"` entries whose `hiddenSpanId` exists with exact matching `[start, end)` bounds, `sourceStatus === "matched"`, and no overlapping `CapturedWorkBlock`, replacing `(entry + hiddenSpan)` with a `CapturedWorkBlock` atomically.

## Privacy, CSV, Rollups, and MCP

- Fastify pino log `redact.paths` covers `*.workBlock`, `*.workBlocks`, `*.blocks`, `*.pinWorkBlock`, `*.firstFingerprint`, `*.secondFingerprint` in addition to `*.label` and `*.note`.
- Rollups apply Work Blocks during `reconstructEditedTimeline` for accurate totals while never emitting labels or notes.
- Report CSV adds trailing `work_block` column (`escapeCsvTextCell(interval.workBlockLabel ?? "")` in Edited basis, `""` in Observed), matching entry-label policy while never exporting private notes.
- MCP `GET /api/v1/mcp/edited-timeline` keeps `savedEntries` strictly claimed-only and adds `blocks[]` (`basis: "captured-evidence"`, `note` redacted to `null` with `noteRedacted: true` unless token has `notes` scope).

## UI Surfaces

- `WorkBlockEditor.tsx`: Unified accessible modal dialog (Escape + focus restore) supporting Label, collapsed private Note (`Show private note` toggle), Start/End + **Snap to active evidence**, Project/Category with `"Replaces N interval exceptions"` preview, Hide/Unhide, Split, Merge across idle breaks, Delete (previewing `"N interval exceptions stay"`), and **Convert to claimed entry** (explicit active-time delta + Unattributed warning).
- Day Sessions: Inline quick-assign pins suggested sessions; **Edit session** / **Edit block** opens `WorkBlockEditor`; contextual banner offers one-click repair when legacy label-only corrections exist.
- Week Overview 30m drawer: Lists touching Work Blocks with full bounds (**Edit whole block**) and offers **Create Work Block** for unclaimed active runs.
- Day Intervals multi-select: Contiguous selections expose **Group as Work Block**; scattered selections explain batch-classification only.
