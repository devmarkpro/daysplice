## 1. Detect a lost session

- [x] 1.1 Add a session tracker to `createDayspliceClient` with tests for a 401 before any session, a lost session, a shared and bounded confirmation check, a stale CSRF token, an unreachable service, a host that establishes a new session and unsubscribing.
- [x] 1.2 Throw the restart explanation for failed requests once the session is lost, and fail session checks at once after that.

## 2. Explain and recover

- [x] 2.1 Expose `sessionLost` from `useDayReview` and show the notice with **Reload** on every view, with the unsaved-changes warning.
- [x] 2.2 Stop the approvals badge poll, the Autopilot status poll and the icon cache check on focus once the session is lost.
- [x] 2.3 Record the notice in `docs/DESIGN.md`.

## 3. Verification

- [x] 3.1 Cover a real service restart with a tab open in a browser test, including the editor message, stopped polling and the reload.
- [x] 3.2 Check the notice on real captures at desktop and phone widths in light and dark, and check that demo mode doesn't change.
