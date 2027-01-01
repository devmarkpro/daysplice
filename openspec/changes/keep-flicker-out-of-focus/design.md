## Context

See proposal.md for the motivation.
`analyzeFocus` in `src/domain/focusMetrics.ts` merges chronologically linked intervals that share a context into runs, then classifies each change between runs.
A run shorter than the brief-switch threshold counts as a distraction, and deep focus runs and the longest run are measured per run.
`partitionReportRangeIntoTimeBins` in `src/domain/reportPatterns.ts` adds every Unknown coverage span to a bin's `unknownMs`, and the heatmaps hatch any cell with `unknownMs > 0`.
`watcherSeams` in `src/domain/reviewContinuity.ts` already identifies one-millisecond gaps that come from watcher rounding rather than missing data.

## Decisions

### Absorb pass-through runs after merging

After runs are built, a run shorter than the pass-through threshold that links directly to the previous run (touching or across a watcher seam) joins that run.
When the run after it links too and has the same context as the previous one, it joins as well, so A, flicker, A becomes one run.
A pass-through run at the start of a linked stretch joins the run after it instead.
Working on runs rather than single intervals means a flicker split into two slices by a title change is judged by its whole length.

The absorbing run keeps its context, role and first interval, and gains the flicker's time, so scored time is unchanged.
Continuity between runs is checked from each run's first interval, which is the same as today when nothing is absorbed.
Only direct links count, so a flicker next to an idle break or Unknown gap still stands on its own.

The browser fallback rule for bare browser captures of up to one second stays as it is.
It removes those captures from scoring entirely, and this rule handles every other kind of flicker.

Filtering short intervals out before building runs was the alternative.
It would drop their time from the scored total and change the "of X active time scored" line for no real reason.

### Default of one second

On real captures most flicker lasts well under a second, while a visit of one or two seconds is often a real glance at mail or chat.
The default stays at one second so those glances still count, and people who want a stricter or looser reading can change it.
It reuses `SUB_SECOND_FLICKER_MS`, the limit that already collapses flicker groups in Day sessions, so Day and Focus agree on what flicker is.

### Seam-aware Unknown in bins

Each bin also records how much of its Unknown time is watcher seams.
A shared domain helper, `hasMissingCoverage`, decides whether a cell is missing coverage, and the cell status and the hatch use it.
It leaves out seams and then needs at least one second of other Unknown time, the same limit that defines flicker.
On real captures a few gaps of a few milliseconds remain after the seams, and they would otherwise still hatch whole hours.
Tooltips and tables still show the exact `unknownMs`, so nothing is hidden.

Leaving out only the seams was the first attempt.
It cleared most cells, but the remaining millisecond gaps still hatched a handful of busy hours on real captures.
A larger minimum, such as one minute, would also hide real short gaps in observation.
