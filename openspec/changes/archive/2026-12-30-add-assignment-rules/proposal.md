# Proposal: Evaluate deterministic assignment rules and explain matches

## Why
Manual assignment alone cannot classify hundreds of weekly window and browser intervals. People need a deterministic, inspectable, offline rules engine (with zero AI or non-deterministic heuristics) that evaluates active rules at read time across all history, respects explicit per-field manual overrides, splits same-app cards when effective project or category changes, explains every winning rule and matched condition, and supports strictly read-only dry-run previews before applying changes.

## What Changes
- Create a pure, bounded deterministic rules engine (`src/domain/assignmentRules.ts`) specifying supported fields (`app`, `title`, `site`, `url`), bounded linear-time operators (`equals`, `contains`, `starts-with`, `ends-with`, `domain-matches`, `glob`), Unicode NFC / case / whitespace normalization, strict length and wildcard bounds (zero arbitrary backtracking regex), invalid-input validation with structured issue codes, independent per-field precedence (`manual override -> first enabled matching rule -> Unassigned`), structured privacy-safe match explanations, and pure read-only dry-run preview (`previewAssignmentRuleset`).
- Extend `src/domain/reconstruct.ts` and `src/domain/editedTimeline.ts` so the active ruleset is evaluated on read at elementary slice granularity:
  - Contiguous same-app slices split whenever effective `projectId`, `categoryId`, `projectRuleId`, or `categoryRuleId` changes (and still merge when app, site, and effective assignments agree).
  - Observed spans carry automatic rule classification only (never manual overrides); Edited spans apply manual overrides independently per field first, then inherit rule classification for non-overridden fields, and expose winning rules and explanations.
- Add versioned rule contracts (`src/contracts/rules.ts` + `fixtures/contracts/rules.v1.json`, `fixtures/contracts/rules-preview.v1.json`), SQLite migration v3 (`assignment_rules` table with pre-migration verified backup) + in-memory parity behind `TimelineStorageRepository`, and atomic revision-logged `replaceRules` + `undo`.
- Add read-only `GET /api/v1/edits/rules`, read-only `POST /api/v1/edits/rules/preview` (strictly using `getRepositoryForRead()`, never creating or writing SQLite state), and authenticated `PUT /api/v1/edits/rules` (requiring `expectedRevision` stale-preview check and CSRF session), wired into both `GET /api/v1/timeline` and `GET /api/v1/edits/timeline` for read-time evaluation across all history, plus `DayspliceClient` and `demoClient` parity.
- Add comprehensive domain, contract, storage, route, long-input safety, and dense-week repeated-evaluation benchmark tests.

## Impact
- **Domain (`src/domain/`)**: new `assignmentRules.ts`, extended `reconstruct.ts`, `editedTimeline.ts`, `weeklyTimeline.ts`, `organization.ts`.
- **Contracts (`src/contracts/`)**: new `rules.ts`, extended `intervalVectors.ts`, `edits.ts`, `index.ts`, plus `fixtures/contracts/rules.v1.json` and `fixtures/contracts/rules-preview.v1.json`.
- **Storage & Server (`src/server/`)**: SQLite migration v3 (`003_assignment_rules`), `mutationEngine.ts`, `inMemoryRepository.ts`, `sqliteRepository.ts`, `routeHelpers.ts`, `timeline.ts`, `edits.ts`, `app.ts`.
- **Client (`src/client/`)**: `DayspliceClient` rule methods, `demoClient.ts` read-time evaluation & preview/apply/undo parity, and expanded-card/inspector rule explanation display.
- **Linked Issue**: #15
