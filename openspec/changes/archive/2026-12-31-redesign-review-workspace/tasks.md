## 1. Review workspace

- [x] 1.1 Verify responsive Day and Week layouts, time navigation and contextual editing with synthetic data.
- [x] 1.2 Verify the brand, favicon, saved appearance and contrast across modes.

## 2. Assignments

- [x] 2.1 Verify inline project and category creation, failed creation and cancellation without losing entry fields.
- [x] 2.2 Run the repository checks and inspect synthetic screenshots.

## Verification

`e2e/review-workspace.spec.ts` covers the following scenarios.

| Scenario | Browser check |
| --- | --- |
| Wide display and narrow display | Day and Week at 1920, 1024, 390 and 195 px, including full width and Week navigation |
| Keep or discard entry changes | Check the label hint, Cancel, Escape and native close, then keep or discard the draft |
| Change the color key | Compare the rendered strip, row and Week colors after switching keys |
| Another tab changed the entry | Change a private note in a second tab, trigger a catalog conflict and check that the older draft cannot overwrite the note |
| Find and correct an interval | Jump to a time inside Code Studio, open the editor and cancel without moving the timeline or revealing titles |
| Escape while saving a draft | Delay a write in the entry, project and rule editors, press Escape and verify recovery after failure |
| Jump between sections and change a filter | Follow all six links, check the section after chart loading and verify Back, Forward and reload |
| Customize and reset | Choose an accent, tone and spacing, reload, reset within a report and check graphic contrast across themes |
| Create both assignments | Create in Week, reload in Day and change category while preserving the private note |
| Recover without losing the draft | Reject a duplicate project in Demo and cancel just the project |
| Refresh fails after creating an assignment | Abort the read following the write in Day and Week, retry the read and count project writes |

`e2e/shell.smoke.spec.ts` covers exploring sample data, reloading and exiting Demo.
`e2e/reports-focus.spec.ts` checks transition counts and mixed-category markers against their rendered cells in both themes.
`tests/domain/reviewOverview.test.ts` checks coverage, gaps, boundaries and the repeated hour.
`tests/client/DayMap.test.tsx` checks both visible occurrences.
`tests/client/appearance.test.ts` checks custom accent contrast and rejects malformed stored colors.
