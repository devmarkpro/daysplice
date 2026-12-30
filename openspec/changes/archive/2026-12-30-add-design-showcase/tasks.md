# Tasks

## 1. Shared styles and local examples

- [x] 1.1 Audit the shell tokens against `docs/DESIGN.md`. Extend the shared color, type, spacing, focus and motion tokens where needed. Record the category mapping and selection treatment in the guide. Test normal text at 4.5:1 and essential edges and focus at 3:1 against their rendered backgrounds, including filtered blocks.
- [x] 1.2 Prepare one synthetic week for both screens. Check source IDs, the midnight split, Saturday's 45 minutes and the exclusion of idle and unknown time from expected daily totals with Vitest.
- [x] 1.3 Link the shell to `/design` and document the URL in the README. For “Open a clean example”, use Playwright to check the initial selection, synthetic label, device, date, zone, hidden titles and static-only requests after navigation and reload. Keep the existing shell health test passing.

## 2. Timeline and state examples

- [x] 2.1 Build the Day and Week ruler, selectable blocks and labeled chart legend. Cover “Inspect a dense day”, “Inspect midnight and sparse activity” and “Identify gaps” with Playwright assertions on dates, continuations, totals, labels, patterns, colors and selection across views.
- [x] 2.2 Show the two preview grips and add category controls. For “Select a block with the keyboard” and “Filter by category”, test accessible names, focus versus selection, non-color cues, switching views and clearing the filter using only the keyboard.
- [x] 2.3 Add the state selector and local retry. For “Compare loading, empty and offline”, check each distinct message, stable state and recovery in Playwright. Confirm no request leaves the static showcase.
- [x] 2.4 Cover “Inspect contrast and motion” and “Navigate a narrow layout” in Playwright. Check the rendered palette, reduced motion, long labels, page overflow and fixed time labels at 1440, 1024 and 390 px and their half widths. Check actual 200% browser zoom and screen-reader names against the design checklist. Record responsive decisions in the guide.

## 3. Visual references

- [x] 3.1 Add Day and Week screenshot assertions at all three widths in the pinned Linux environment. Keep functional checks on every host. Document comparison, explicit regeneration and approval in `docs/DESIGN.md`. Verify the instructions from a clean build and update the README and AGENTS.md together for any new command.
- [x] 3.2 Review the six synthetic candidates and captures of the additional states against the checklist. Attach the images for review and record the six approved references. For “Detect a visual regression”, temporarily change the selection edge and verify that the comparison produces a diff without rewriting any reference. Revert the temporary change and confirm a clean comparison.

## 4. Integration

- [x] 4.1 Run `npm run check` and the pinned image comparison. Review the results against [issue #3](https://github.com/devmarkpro/daysplice/issues/3) and report any missing checks or approvals.

## Workflow follow-up

- After verification, archive only `add-design-showcase` and review the resulting spec diff. Leave `add-day-review` open.
