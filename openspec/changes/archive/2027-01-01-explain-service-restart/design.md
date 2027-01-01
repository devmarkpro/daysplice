## Context

See proposal.md for the motivation.
Every request from `DayspliceClient` goes through one helper, `requestAndParse` in `src/client/api/client.ts`.
The service answers `401` with code `unauthorized` for a missing session and also for a missing or stale CSRF token, and several client paths already refresh the session and retry once on `401`.
A browser only gets a new session cookie from a top-level page load, so a fetch can't recover a lost session.

## Decisions

### Detect the loss in the client

A tracker inside `createDayspliceClient` remembers whether a session check ever succeeded.
A `401` from the session check after that means the session is gone.
A `401` from any other route triggers one session check first, shared by concurrent failures, because a stale CSRF token also answers `401` while the session is fine.
A check that can't reach the service is a different problem, so it never counts as a lost session.
The check gives up after five seconds, so a stalled service can't hold a failed save open.

Detecting it here covers every caller, including paths that aren't polling.
Watching only the approvals badge poll was the alternative, but it would miss a save or a Settings read that fails first.

### One explanation everywhere

Once the session is lost, a failed request throws "Daysplice restarted. Reload this tab to continue." with status `401`.
The entry editor and other dialogs are modal, so they cover a page notice, and this message still tells the person what happened inside them.
The editor keeps the draft, as it does for any failed save.

### A notice with one action

`useDayReview` exposes `sessionLost` from the client through `useSyncExternalStore`, and `DayReview` shows a notice at the top of the workspace on every view.
It follows the existing error alerts: an error indicator, a short heading, one sentence on what still works and a primary **Reload** button.
It sticks to the top of the page so a person scrolled deep into a day still sees it.
When the entry editor or Settings has unsaved changes, **Reload** first says that reloading discards them, with **Reload anyway** and **Keep editing**.
**Keep editing** takes focus, as in the discard dialogs, and focus returns to **Reload** when the person keeps editing.
Restoring drafts after the reload was the alternative, but it would need a second copy of every draft format and could restore a draft against changed data.

### Stop asking

A lost session only comes back with a reload.
The approvals badge poll, the Autopilot status poll and the icon cache check on focus stop once it is lost.
The client also fails a session check at once instead of calling the service again, so the existing retry paths stop repeating the same `401`.
A desktop or headless host can still establish a new session with its bootstrap secret, which clears the lost state without a reload.
Reads that don't need a session, such as the timeline and reports, keep working.

## Risks

- A service that restarts and keeps sessions would never trigger the notice, which is the right result.
- A person can dismiss nothing, so the notice stays until they reload.
  That is deliberate, because every edit fails until then.
