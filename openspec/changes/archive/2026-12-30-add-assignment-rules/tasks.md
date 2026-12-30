# Tasks

## 1. Pure deterministic rules engine and timeline read-time integration (#15)

- [x] 1.1 Create `src/domain/assignmentRules.ts` with supported fields (`app`, `title`, `site`, `url`), bounded linear-time operators (`equals`, `contains`, `starts-with`, `ends-with`, `domain-matches`, `glob`), Unicode/whitespace/case normalization, strict length/wildcard bounds, structured `validateAssignmentRuleset`, compiled fast-path `compileAssignmentRuleset`, independent per-field evaluation with privacy-safe `FieldAssignmentExplanation`, and pure `previewAssignmentRuleset`.
- [x] 1.2 Extend `src/domain/reconstruct.ts` and `src/domain/editedTimeline.ts` to evaluate active rules on read at elementary slice granularity, split adjacent same-app cards when effective project/category/rule changes, preserve Observed automatic-only vs Edited manual-override-first precedence, and attach slice-accurate per-field match explanations.

## 2. Versioned contracts, SQLite v3 storage, and read-only preview / apply APIs (#15)

- [x] 2.1 Create `src/contracts/rules.ts`, extend `src/contracts/intervalVectors.ts`, `src/contracts/edits.ts`, and `src/contracts/index.ts`, and add `fixtures/contracts/rules.v1.json` and `fixtures/contracts/rules-preview.v1.json`.
- [x] 2.2 Add SQLite migration v3 (`003_assignment_rules`), `replaceRules` + `undo` snapshot support in `src/server/storage/` (`repository.ts`, `mutationEngine.ts`, `inMemoryRepository.ts`, `sqliteRepository.ts`), wire read-time active ruleset evaluation in `routeHelpers.ts` for both `/api/v1/timeline` and `/api/v1/edits/timeline`, and register `GET /api/v1/edits/rules`, read-only `POST /api/v1/edits/rules/preview`, and authenticated `PUT /api/v1/edits/rules` in `src/server/routes/edits.ts` and `src/server/app.ts`.
- [x] 2.3 Extend `src/client/api/client.ts` and `src/client/day-review/demoClient.ts` with rule listing, read-only preview, apply, and undo parity, and surface winning rule explanations inside expanded Day/Week card details.

## 3. Comprehensive verification, long-input safety, dense-week benchmark, and review (#15)

- [x] 3.1 Write domain unit tests (all operators, normalization, invalid inputs, ties, missing inputs, reordered/disabled rules, repeat-run determinism, same-app splitting, independent manual-override precedence, 50 KB long-input safety, and repeated dense-week benchmark), contract tests, SQLite v2->v3 migration + undo tests, and route/preview read-only guarantee tests.
- [x] 3.2 Update `AGENTS.md`, `README.md`, `fixtures/README.md`, and `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
