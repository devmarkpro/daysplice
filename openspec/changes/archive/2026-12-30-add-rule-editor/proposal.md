# Proposal: Build a rule editor with live validation and dry-run preview

## Why
The deterministic assignment rules engine (#15) provides read-time evaluation, match explanations, and read-only dry-run previews at the API boundary, but people need a visual, keyboard-accessible rule builder in the Daysplice workspace so they can compose conditions with live inline validation, test sample inputs, reorder priorities safely, dry-run changes over a chosen sample range without persisting anything, explicitly apply a fresh preview across all history, reject stale previews, undo cleanly while keeping manual overrides, and see why any block matched and how to resume automatic assignment.

## What Changes
- Extend `useDayReview` (`src/client/day-review/useDayReview.ts`) to load active assignment rules (`getRules`), expose strictly read-only `previewRules`, and expose revision-checked `replaceRules` with explicit stale-preview (`409 revision-conflict`) detection and timeline refresh.
- Create `RulesPanel` (`src/client/day-review/RulesPanel.tsx`) opened via a `Rules` button in the Day/Week toolbar:
  - Accessible rule composer supporting add/delete rule, enable/disable toggle, explicit keyboard-accessible Move up / Move down priority controls, match mode (`All` / `Any`), multi-condition builder (`app`, `title`, `site`, `url` × `equals`, `contains`, `starts-with`, `ends-with`, `domain-matches`, `glob` + `caseSensitive`), and independent Project / Category assignment selectors.
  - Synchronous live inline validation (`validateAssignmentRuleset`) rendering per-rule and per-condition issues as the user types.
  - Live interactive **Sample match tester** (`evaluateAssignmentRules`) showing immediate winning Project/Category and condition reasons against editable synthetic inputs.
  - Read-only **Dry-run preview** over a chosen sample range (Selected day, Selected week, or Custom date range) clearly explaining that preview dates limit the sample only while applying updates the live ruleset for all history; displays matched counts, changed assignments, manual-override conflicts, per-rule breakdown, and privacy-safe before/after examples without writing anything.
  - Explicit **Apply ruleset to all history** button gated on valid draft + fresh matching preview, passing `expectedRevision: preview.baseRevision` so stale previews are rejected cleanly with a prompt to re-preview, alongside toolbar **Undo** restoring the prior revision while preserving manual overrides.
- Enhance `OrganizationControls.tsx` (`AssignmentExplanationDetails` and `OrganizationAssignmentControls`) so every captured block clearly explains why each field matched (or was overridden) and how to resume automatic rule assignment (`Reset to automatic`).
- Add comprehensive client unit tests, Playwright E2E tests (including live fake-ActivityWatch + Demo flows, stale preview rejection, undo preserving manual overrides, and responsive layout/contrast checks), synthetic screenshots at 1440/1024/390px, and `docs/DESIGN.md` updates.

## Impact
- **Client (`src/client/day-review/`)**: new `RulesPanel.tsx`, updated `useDayReview.ts`, `DayReview.tsx`, `OrganizationControls.tsx`, `DayReview.module.css`.
- **Tests (`tests/client/`, `e2e/`)**: new `tests/client/rulesEditor.ui.test.tsx` and `e2e/rule-editor.spec.ts`.
- **Docs**: `docs/DESIGN.md`.
- **Linked Issue**: #16
