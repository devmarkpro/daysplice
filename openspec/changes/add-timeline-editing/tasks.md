# Tasks

## 1. Persistence, Edited timeline engine, and UI session security (#8)

- [x] 1.1 Implement pure Edited timeline reconstruction in `src/domain/editedTimeline.ts` (precedence saved entry > hidden span > observed, fixed-instant anchors, changed/missing source detection, non-overlap validation, conflict trimming/splitting, and independent Observed vs. Edited totals) with unit tests including the roadmap meeting example.
- [x] 1.2 Define v1 editing and session JSON contracts in `src/contracts/` with matching plain JSON fixtures under `fixtures/contracts/` and contract tests.
- [x] 1.3 Implement `TimelineStorageRepository` with both an in-memory adapter and a `node:sqlite` adapter (`src/server/storage/`), owner-only permissions (`0600`), versioned migrations, online pre-migration backups, restart recovery, revisions, and atomic undo; enforce storage boundary via ESLint.
- [x] 1.4 Implement authenticated UI sessions (`src/server/auth/uiSession.ts`) and `/api/v1/session` + `/api/v1/edits/*` routes (create, update, delete, hide, correct/move-captured, restore, undo, and Edited timeline reads), testing anonymous/MCP rejection with valid Origin, log redaction, device isolation, conflict resolution, and restart persistence.

## 2. Day view CRUD experience (#9)

- [ ] 2.1 Add Observed/Edited view switcher and keyboard-accessible create, edit, delete, hide, restore, and undo flows in the Day Review UI with exact date/time and notes inputs.
- [ ] 2.2 Support splitting and merging compatible entries with inline validation for invalid intervals, conflicts, and incompatible metadata.
- [ ] 2.3 Verify persistence, undo, failed-save recovery, and recalculated Observed/Edited totals with Vitest and Playwright E2E tests.

## 3. Direct timeline move and resize gestures (#10)

- [ ] 3.1 Add pointer-capture move and edge-resize gestures on daily timeline blocks with ghost destination preview, snapped times, exact duration, conflict preview, Escape cancel, and equivalent keyboard controls.
- [ ] 3.2 Verify very short blocks, scrolling, midnight crossings, overlapping edits, pointer cancellation, and undo with Vitest and Playwright E2E tests.
