## Verification

- [x] Reproduce fragmented captures and the assignment-only attribution loss with a fake upstream and demo.
- [x] Test session boundaries, clock changes, evidence conservation and precision.
- [x] Verify small and large layouts, keyboard inspection, editing, filters and fallback to exact intervals.
- [x] Test unclassified reports, attribution switches and bounded details.
- [x] Run the full checks, archive the change and review the resulting specifications.

`tests/domain/reviewSessions.test.ts` checks boundaries, mixed assignments, repeated hours, overnight identity, focus coverage and browser fallback.
`e2e/session-review.spec.ts` covers both overview journeys, page restoration, draft reversion, assignment, website attribution and Undo.
`e2e/dense-selection.spec.ts` explicitly selects Intervals so the original rendering budgets still exercise every row.
