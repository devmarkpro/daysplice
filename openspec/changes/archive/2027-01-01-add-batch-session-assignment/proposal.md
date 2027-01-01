# Proposal: Add atomic batch session and multi-interval Project/Category assignment (#88)

## Why

Real ActivityWatch days routinely fragment a single work session into 20–260+ short captures (with nearly half under 1 second and over a thousand 1ms watcher seams per day). Assigning a project or category to a session or a group of intervals today requires editing each interval one by one—turning one logical action into dozens of edits and dozens of separate undo steps.

This change delivers **Phase 0 + Phase 1** of the **Captured Work Blocks** architecture (#88 + #89): the Focus browser-flicker continuity fix, a pure selection planner and evidence fingerprint module, an atomic single-revision batch assignment endpoint across SQLite, in-memory, and Demo backends, and bulk Project/Category assignment across **Day Sessions**, **Week Overview (30-minute drawers)**, and **Day Intervals (multi-select)**.

## What Changes

- **Focus browser-flicker continuity fix (`src/domain/reviewContinuity.ts`)**: Ignore `<= 1s` bare-browser app captures linked to an adjacent site in the same browser (`viaApp === label`) based on evidence alone, independent of project/category assignment, so bulk-assigning a session never turns 1ms browser flickers into fake Focus context switches.
- **Pure selection planner & evidence fingerprints (`src/domain/selectionPlanner.ts`)**:
  - Merge contiguous selected active spans across 1ms watcher seams into minimal half-open `[start, end)` override ranges.
  - Partition mixed selections transparently into active capture runs, unchanged idle/unknown/hidden spans, and overlapping saved entries.
  - Compute field assignment summaries (`uniform` / `mixed` / `unassigned`) and plan **Keep mixed**, **Set for all**, **Only unassigned**, and **Reset to automatic** actions.
  - Compute deterministic privacy-safe evidence fingerprints (`count`, `activeMs`, `digest`) over all source events (used for UI draft tracking in #88 and ready to persist on Captured Work Blocks in #89, while #88 field-override writes continue carrying bounded `sourceAnchors` capped at 64 per range and 1024 per batch).
- **Atomic batch assignment contract, storage, and API (`POST /api/v1/edits/batch-assign`)**:
  - Zod v1 request schema (`batchAssignRequestV1Schema`, bounded to `<= 200` ranges and `<= 200` entry updates) and authenticated UI session + CSRF + `expectedRevision` endpoint.
  - Single-revision `executeBatchAssign` in `src/server/storage/mutationEngine.ts` updating `fieldOverrides` and optional `entries` atomically in SQLite, in-memory, and Demo backends so one Undo reverses the entire action.
- **Three review UI surfaces (Observed basis strictly read-only)**:
  - **Day Sessions (`SessionReview.tsx`)**: Session-level Project/Category quick-assign controls (mixed-session aware + Reset to automatic) and display-only collapsing of consecutive `<1s` flicker runs inside expanded session details (expandable for full raw evidence).
  - **Week Overview (`SessionReview.tsx`)**: Slot-level assignment for active runs clipped to the 30-minute slot, listing touching saved entries as explicit opt-in checkboxes and disabled on Observed basis.
  - **Day Intervals (`TimelineCardList.tsx`)**: Accessible checkboxes, Shift-click range selection, keyboard shortcuts, and a sticky batch plan bar previewing exact run count, active duration, unchanged idle/unknown spans, and saved entry updates.

## Impact

- Closes #88 and establishes the shared Phase 0 + Phase 1 foundation for Captured Work Blocks (#89).
- Keeps **Observed** 100% immutable, preserves 100% of app/site attribution across Reports/Treemap/Sankey/Focus/Rollups, keeps `manualEntryMs` unchanged for captured ranges, and enforces zero private-data leakage.
