## Why

On a busy day close to half of the rows in Day **Sessions** are Idle or Unknown gaps.
Each gap takes a full row with two clock times, an icon and a chevron, so the work sessions are hard to scan and a phone shows only a few of them at a time.
Some rows are Unknown gaps shorter than a second, which come from watcher timing and tell the person nothing.
Most work sessions also end in "<1s unknown" for the same reason.
Issue #138 collects this.

## What Changes

- Show Idle and Unknown time between two sessions as a slim separator with its kind and duration, instead of a session row.
  Adjacent gaps share one separator, and the separator doubles as the divider between the sessions around it.
- Give a break of an hour or more, such as the night before the first session, a taller separator with its start and end times.
- Don't show a separator for a gap in which neither kind reaches a second, such as watcher timing, and leave sub-second Unknown time out of a session's summary line.
  The time stays in every total.
- Keep each separator a button that opens the gap's intervals, with **Inspect** on each one, and give it an accessible name with its kind, duration and clock times.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: Day sessions fold the gaps between sessions into separators.

## Impact

Day session grouping stays as it is, and a new pure step in `src/domain/reviewSessions.ts` folds gap groups for display.
`SessionReview.tsx` renders the separators, and the Day strip, session landing and citation landing find them through the same data attributes as session rows.
Totals, the Day strip, **Intervals**, **Find time**, the review queue, Week and saved edits don't change.
