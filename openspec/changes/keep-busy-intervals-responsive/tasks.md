## 1. Rows

- [x] 1.1 Contain rows at rest with `content-visibility: auto`, and leave hovered, focused, expanded, dragged and outlined rows uncontained.
- [x] 1.2 Mount a busy day's rows in steps, with the selected row and a saved scroll position handled first.
- [x] 1.3 Select the interval inside `flushSync` before the strip jump looks its row up.

## 2. Verification

- [x] 2.1 Cover stepped mounting, the selected row and the scroll restore in unit tests.
- [x] 2.2 Cover a busy day, a far jump, focus rings and the picker in a browser test with a synthetic day of 5,000 captures, and log the timings.
- [x] 2.3 Record the decision in `docs/DESIGN.md`.
