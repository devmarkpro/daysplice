# Tasks

## 1. Controller hooks and RulesPanel UI (#16)

- [x] 1.1 Extend `src/client/day-review/useDayReview.ts` to load active rules (`getRules`), expose strictly read-only `previewRules`, and expose explicit revision-checked `replaceRules` with stale-preview (`409 revision-conflict`) handling and timeline refresh.
- [x] 1.2 Create `src/client/day-review/RulesPanel.tsx` with multi-condition rule composer, live inline validation (`validateAssignmentRuleset`), interactive sample match tester (`evaluateAssignmentRules`), accessible Move up/down rule ordering, selectable preview range (Selected day / Selected week / Custom dates) with explicit sample-vs-all-history & undo explanation, dry-run summary/conflict/before-after results, fresh-preview-gated explicit Apply, stale-preview rejection alert, and Discard draft action.
- [x] 1.3 Wire `RulesPanel` into `src/client/day-review/DayReview.tsx` (toolbar `Rules` toggle, Escape/focus restoration), refine `OrganizationControls.tsx` explanation & Reset-to-automatic guidance, and add responsive dark-surface styles in `src/client/day-review/DayReview.module.css`.

## 2. Tests, visual verification, docs, and review (#16)

- [x] 2.1 Write React Testing Library tests (`tests/client/rulesEditor.ui.test.tsx`) and Playwright E2E tests (`e2e/rule-editor.spec.ts`) covering inline validation, sample matches, accessible reordering, zero-write dry-run preview, before/after examples & manual-override conflicts, stale-preview rejection (`409`), explicit apply across history, block explanation + Reset to automatic, and undo preserving manual overrides.
- [x] 2.2 Capture and inspect synthetic screenshots at 1440px, 1024px, and 390px, update `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
