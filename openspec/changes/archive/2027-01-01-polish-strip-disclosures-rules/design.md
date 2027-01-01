## Context

See proposal.md for the motivation.
`dayOverview` in `src/domain/reviewOverview.ts` places spans on a strip from the first capture to the last and labels eight equal slices.
`DayMap` renders one jump button per label, so a label also marks where its button starts.

## Decisions

### Widen the strip to whole steps

The strip now starts at the first capture rounded down to a clean local step and ends on a whole step after the last capture.
The step is the smallest of 1, 2, 5, 10, 15 or 30 minutes, or 1, 2, 3, 4, 6 or 12 hours, that needs at most eight labels.
Each step divides a day evenly, so a label always reads like 09:00 or 09:30.
Rounding happens in local wall-clock time, so zones with half-hour offsets still label whole hours.
Each label is resolved at its own local step rather than by adding the step to the previous one.
Across a daylight-saving change one step holds more or less real time, so `DayMap` sizes each jump button to its real length.
A repeated fall-back hour keeps both of its labels.
Where the clocks skip midnight, the strip starts at the day's first instant instead of rounding back into the previous day.
Jumps into the padding before the first capture or after the last one land on the nearest capture.

Keeping the old span and labelling only the whole hours inside it was the alternative.
The first and last buttons would then cover partial hours without a label on every day, not only on a daylight-saving change.

### One global disclosure style

A single `:where(summary)` rule in `global.css` replaces the native marker with a CSS chevron, adds a focus ring and a 44 px target.
`:where()` keeps it at zero specificity, so components that restyle their summaries still can.
The toolbar **How to review** button has its own icon and opts out of the chevron.
A shared React component was the alternative, but it would touch all seventeen call sites for the same result.

### Rules preview date

`chooseRulesPreviewDate` keeps the reviewed day when it has activity or when nothing is known, and otherwise picks the latest day with activity.
DayReview reads those days from the data it already loaded for the range: the week timeline, the report summary or the rollup.
Two domain helpers turn that data into dates, and a Week span that runs past midnight counts for both days.
It makes no extra request.
