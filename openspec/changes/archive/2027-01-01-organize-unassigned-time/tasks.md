## 1. Group unassigned time

- [x] 1.1 Add `organizeUnassignedTime` in `src/domain/organizeTime.ts` with tests for Reports parity, ranking, words inside longer words, manual clears, private browsing, missing fields, midnight, daylight saving, trimmed spans, generic words, repeated title words and caps.

## 2. Organize in Reports

- [x] 2.1 Add the Organize question with coverage, groups, samples, loading, error and empty states, and the **Organize unassigned time** action on the Unassigned total.
- [x] 2.2 Prepare a rule from a group with an existing or new project or category, and explain a missing choice.
- [x] 2.3 Open the rule builder with the prepared rule and the report range, and show the applied rule with **Undo** in Organize.
- [x] 2.4 Record the design in `docs/DESIGN.md`.

## 3. Verification

- [x] 3.1 Cover Organize and the prepared rule in UI tests, and the demo journey from group to dry run, apply and Undo in a browser test.
- [x] 3.2 Check Organize on real captures and in `/demo` at desktop and phone widths in light and dark.
