## Context

See proposal.md for the motivation.
`reviewSessions` in `src/domain/reviewSessions.ts` builds the Day feed.
Every Idle, Unknown, Hidden or saved-entry span starts its own group, and a one-millisecond watcher seam stays with the group before it.
`DaySessions` in `src/client/day-review/SessionReview.tsx` renders each group as a `Chapter` row, and a group without active time gets a compact version of the same row.
The Day strip, session landing from the review queue and citation landing from Daily Brief find rows through `data-story-*` attributes on each list item.

## Decisions

### Fold for display, keep the grouping

A new pure function, `foldSessionGaps`, takes the groups that `reviewSessions` returns and replaces each run of consecutive gap groups with one gap item.
A gap group has no Work Block and only Idle or Unknown members.
Hidden spans and saved entries are changes the person made, so they keep their rows.

Grouping stays as it is, so session boundaries, AI title fingerprints and batch assignment scopes don't move.
Treating sub-second Unknown time like a watcher seam inside a session was the alternative.
It would merge some sessions, which changes what a saved title or a pinned block refers to, and it isn't needed to make the list readable.

### What a separator shows

A separator shows the glyph of its larger kind and each kind that lasts at least a second with its duration, for example "Idle 12m · Unknown 19s".
The duration is the sum of the exact member durations, rounded once for display.
A run with no Idle time and less than a second of Unknown time gets no separator, and its time stays in every total.
The same one-second limit, `SUB_SECOND_FLICKER_MS`, already collapses quick switches and keeps flicker out of focus scores.

A session's summary line only mentions Unknown time when it reaches a second.
The expanded session still says how many one-millisecond gaps it excluded.

### Short and long separators

A short separator is a slim row at the meta text size in the secondary colour, with a dashed rule, the same gap language as the Intervals gap cards.
Unknown time uses the Unknown hatch in the rule, because Daybreak reserves hatching for unknown coverage.
It replaces the divider between the sessions around it instead of adding a second line.

A break of an hour or more gets a taller row at body size with its start and end times in the time column, so the night before the first session and a long lunch stay easy to find.
An hour keeps short pauses between meetings quiet while still marking the breaks that shape a day.

### Keyboard, screen readers and touch

Each separator is a native button with `aria-expanded`, following the one disclosure control.
Its accessible name is the visible label followed by the clock times, such as "Idle 13m, 04:21 to 04:35", or "at 22:20" when the gap starts and ends in the same minute.
The name is set on the button so it reads the same in every browser, and it starts with the visible words so voice control can use them.
The target is at least 24 px tall with a pointer and 44 px on touch.
Opening a separator shows its intervals 16 at a time with **Inspect**, the same details as a session.

### Landing

Separators carry the same `data-story-*` attributes as session rows, so a Day strip jump into a break lands on its separator.
A separator opens when the Day anchor matches one of its groups, or falls inside it when no group matches exactly.
Unknown time under a second has no row, so a jump into it lands on the next session.

## Risks

- A long run of short breaks still takes one slim row each.
  Each one is now a fraction of the height of a session, and merging breaks across sessions would hide where the work stopped.
- Tests and screenshots that counted gap rows change, and the working Day references need new images from CI.
