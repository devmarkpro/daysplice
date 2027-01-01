## 1. Fold gaps

- [x] 1.1 Add `foldSessionGaps` to `src/domain/reviewSessions.ts`, with domain tests for a short break, adjacent gaps, a sub-second Unknown gap, Unknown time between Idle gaps, a long break, Hidden and saved-entry rows, a Work Block with Idle time, and the first and last gap of a day.
- [x] 1.2 Render gap items as separators in `DaySessions`, with landing attributes, the open rule for the Day anchor and the interval details.
- [x] 1.3 Leave sub-second Unknown time out of a session's summary line.

## 2. Design

- [x] 2.1 Style short and long separators with the shared tokens, the dashed gap rule and the Unknown hatch, in light and dark, at desktop and phone widths and with a saved accent.
- [x] 2.2 Record the separator decisions in `docs/DESIGN.md`.

## 3. Verification

- [x] 3.1 Cover the keyboard name, expanded state, **Inspect**, touch target and Day strip landing in client and browser tests.
- [x] 3.2 Check that totals, the Day strip, **Find time** and the review queue don't change, and that the fragmented phone check still passes.
- [x] 3.3 Check Day sessions on real captures and update the working Day references.
