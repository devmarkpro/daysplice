## Why

The local service keeps UI sessions in memory and only issues a new session cookie on a top-level page load.
When the service restarts while a tab is open, the tab's cookie no longer matches anything.
Reports still show, because those reads don't need a session, but the tab polls `/api/v1/session` and `/api/v1/edits/proposals` every 15 seconds and gets `401` each time.
Edits, settings and agent approvals then fail with "No active UI session found.", and a **Retry** button that can't help.
Nothing on the page says that a reload fixes it.
Issue #148 collects this.

## What Changes

- Notice a lost session in the API client: a `401` after the tab had a session, confirmed by one session check when it came from another route.
- Show a notice at the top of the workspace that Daysplice restarted, with a **Reload** action that warns first when there are unsaved entry or settings changes.
- Give every failed request the same explanation, so dialogs that cover the notice, such as the entry editor, say why saving failed and keep the draft.
- Stop the approvals badge and Autopilot status polling and the icon cache check on focus once the session is lost, and stop asking for a session that can't come back.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: a tab explains a lost session after a service restart and recovers with a reload.

## Impact

`src/client/api/` gains a small session tracker behind `createDayspliceClient`, exposed as an optional `sessionStatus` on `DayspliceClient`.
`useDayReview` exposes `sessionLost`, and `DayReview` renders the notice.
The demo client has no session to lose, so demo mode doesn't change.
The server doesn't change.
