## 1. Detect a lost session

- [ ] 1.1 Add a session tracker to `createDayspliceClient` with tests for a 401 before any session, a lost session, a shared confirmation check, a stale CSRF token, an unreachable service and unsubscribing.
- [ ] 1.2 Throw the restart explanation for failed requests once the session is lost, and fail session checks at once after that.

## 2. Explain and recover

- [ ] 2.1 Expose `sessionLost` from `useDayReview` and show the notice with **Reload** on every view, with the unsaved-changes warning.
- [ ] 2.2 Stop the approvals badge poll, the Autopilot status poll and the icon cache check on focus once the session is lost.
- [ ] 2.3 Record the notice in `docs/DESIGN.md`.

## 3. Verification

- [ ] 3.1 Cover a real service restart with a tab open in a browser test, including the editor message, stopped polling and the reload.
- [ ] 3.2 Check the notice on real captures at desktop and phone widths in light and dark, and check that demo mode doesn't change.
