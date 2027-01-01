# Proposal: Add Captured Work Blocks for stable session editing with preserved attribution (#89)

## Why

Phase 0 and Phase 1 (#88) delivered atomic batch Project and Category assignment across fragmented sessions, Week slots, and Day intervals. However, adding a label or private note to captured work still converts it into a `correction` manual entry (`correctCapturedSpan`), which erases app and website attribution (`Unattributed` in Reports/Treemap/Sankey/Focus/Rollups), fragments sessions, and prevents split/merge.

This change delivers **Phase 2** of the **Captured Work Blocks** architecture (Approach B): first-class, evidence-backed `CapturedWorkBlock` records separate from claimed `entries`, so users can label, annotate, pin, resize, split, merge across idle breaks, hide, delete, or explicitly convert sessions without losing timing accuracy or app/site attribution.

## What Changes

- **Pure domain Work Blocks model, precedence, and blocks-first sessions (`src/domain/workBlocks.ts`, `src/domain/editedTimeline.ts`, `src/domain/reviewSessions.ts`, `src/domain/reports.ts`, `src/domain/reportCsv.ts`, `src/domain/mcpProjection.ts`)**:
  - Introduce `CapturedWorkBlock` (`id`, `deviceId`, `label`, private `note`, `start`, `end`, `projectMode`/`projectId`, `categoryMode`/`categoryId`, `hidden`, `evidenceFingerprint`, timestamps), kept non-overlapping per device and orthogonal to claimed `entries`.
  - Enforce exact precedence in `reconstructEditedTimeline`: `Claimed entry > Explicit hidden span > Hidden Work Block (active slices only) > Interval override (exception) > Visible Work Block field > Rule`.
  - Preserve exact Observed active evidence inside Work Blocks (never turning idle, unknown, or 1ms watcher seams into active time) and 100% app/site attribution across Reports, Treemap, Sankey, Focus, Rollups, CSV (with formula-guarded `work_block` column in Edited CSV), and MCP.
  - Render saved Work Blocks first in `reviewSessions()` as stable pinned chapters (`blockId:date` keys, midnight continuation markers, and fingerprint-based drift cues).
- **Contracts, SQLite migration `005_work_blocks`, atomic storage mutations, HTTP routes, and MCP parity**:
  - Add v1 Work Block schemas, versioned contract fixtures (`edit-work-block-mutation.v1.json`, `mcp-edited-timeline.v1.json`), and `005_work_blocks` SQLite migration (with automatic pre-migration backup) plus `beforeWorkBlocks`/`afterWorkBlocks` Undo snapshots across SQLite, in-memory, and Demo backends.
  - Expose authenticated routes for create, update, delete, split, merge (across idle breaks), convert-to-claimed-entry, optional batch-assign `pinWorkBlock`, and safe legacy label-only correction repair (`POST /api/v1/edits/work-blocks/repair-corrections`).
  - Redact all block label/note paths in Fastify pino logs, exclude block labels/notes from Rollups, keep MCP `savedEntries` claimed-only, and expose `blocks[]` with explicit `basis: "captured-evidence"` and `notes`-scope redaction.
- **Unified Session / Work Block Editor & review surfaces (`WorkBlockEditor.tsx`, `SessionReview.tsx`, `BatchAssignControls.tsx`, `TimelineCardList.tsx`, `DayReview.tsx`)**:
  - **Day Sessions**: Inline assignment on a suggested session pins it as an unlabeled Work Block; **Edit session** / **Edit block** dialog supports Label, collapsed private Note, Project/Category with exception replacement preview (`"Replaces N interval exceptions"`), evidence-snapped Resize, Split, Merge across idle breaks, Hide/Unhide, Delete (previewing `"N interval exceptions stay"`), and explicit **Convert to claimed entry** (previewing exact active-time delta and attribution loss), plus a one-click banner when legacy label-only corrections can be safely repaired.
  - **Week Overview (30-min drawer)**: Lists touching Work Blocks with full bounds (**Edit whole block**) and offers **Create Work Block** for unclaimed active runs.
  - **Day Intervals multi-select**: Offers **Group as Work Block** for contiguous selections (with a clear inline cue when scattered selections have unselected captures in between).

## Impact

- Closes #89 and completes the Captured Work Blocks roadmap.
- Keeps **Observed** 100% immutable, preserves 100% app/site attribution and exact active/idle/unknown math across every surface, keeps private notes collapsed and redacted, and preserves full single-step Undo across all operations.
