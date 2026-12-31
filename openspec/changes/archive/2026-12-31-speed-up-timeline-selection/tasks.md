## 1. Measure and improve selection

- [x] 1.1 Reproduce the delay in Day and Week with synthetic events and record baseline timings.
- [x] 1.2 Reuse unchanged work without losing selection, editing, scrolling or gesture behavior.
- [x] 1.3 Verify both scenarios in a repeatable browser test and document the result and limitations.
- [x] 1.4 Run the full checks and review the OpenSpec diff.

`e2e/dense-selection.spec.ts` exercises both scenarios, including keyboard editing and a 15-second capture in both views.
Both selection budgets failed against `b34180f` and passed in Chromium and WebKit after the change.
See `docs/DESIGN.md` for measurements and limitations.
