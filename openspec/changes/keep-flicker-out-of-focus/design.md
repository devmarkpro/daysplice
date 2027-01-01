## Context

See proposal.md for the motivation.
`analyzeFocus` in `src/domain/focusMetrics.ts` merges chronologically linked intervals that share a context into runs, then classifies each change between runs.
A run shorter than the brief-switch threshold counts as a distraction, and deep focus runs and the longest run are measured per run.
`partitionReportRangeIntoTimeBins` in `src/domain/reportPatterns.ts` adds every Unknown coverage span to a bin's `unknownMs`, and the heatmaps hatch any cell with `unknownMs > 0`.
`watcherSeams` in `src/domain/reviewContinuity.ts` already identifies one-millisecond gaps that come from watcher rounding rather than missing data.

## Decisions

### Absorb pass-through groups after merging

Runs are built as before, and captures that aren't scored, such as unassigned apps in Category grouping, now form their own unscored stretches instead of being dropped.
A pass-through group is a set of linked runs or unscored stretches that are each shorter than the threshold and together still shorter than it.
A group joins the scored run right before it when it links directly to that run (touching or across a watcher seam).
When the run after it links too and has the same context, it joins as well, so A, flicker, A becomes one run and the tool switch across it still counts as a same-context switch.
A group at the start of a linked stretch joins the run after it instead.
Judging the group by its total means a flicker split by a title change, or two windows fighting over focus for several seconds, is never hidden.

Scored visits in a group add their time to the run, so scored time is unchanged.
Unscored visits only link the runs around them and add no scored time, which keeps the "of X active time scored" line honest.
Unscored stretches that aren't absorbed become barriers, as before.
Continuity between runs is checked from each run's first and last capture of any kind.
Only direct links count, so absorption never bridges an idle break or an Unknown gap.

A visit to a category tagged as Distraction is never treated as flicker, because the existing rule counts such a visit whatever its length.

The browser fallback rule for bare browser captures of up to one second stays as it is.
It removes those captures from analysis entirely, and this rule handles every other kind of flicker.

Filtering short intervals out before building runs was the alternative.
It would drop their time from the scored total and couldn't tell one flicker from a long chain of them.

### Default of one second

On real captures most flicker lasts well under a second, while a visit of one or two seconds is often a real glance at mail or chat.
The default stays at one second so those glances still count, and people who want a stricter or looser reading can change it.
It reuses `SUB_SECOND_FLICKER_MS`, the limit that already collapses flicker groups in Day sessions, so Day and Focus agree on what flicker is.

### Seam-aware Unknown in bins

Each bin also records how much of its Unknown time is watcher seams.
A shared domain helper, `hasMissingCoverage`, decides whether a cell is missing coverage, and the hatch uses it.
Cell status, tooltips and tables keep the exact Unknown time, so a bin with only a sub-second gap still has its row and tooltip.
It leaves out seams and then needs at least one second of other Unknown time, the same limit that defines flicker.
On real captures a few gaps of a few milliseconds remain after the seams, and they would otherwise still hatch whole hours.

The daily summary marks a day partial only when one of its cells misses coverage or an incomplete range touches it, so a day with only seams and sub-second gaps reads as complete, and the day and its cells always agree.
Day and range totals still report the exact Unknown time.

Focus continuity stays stricter on purpose: an Unknown gap of a few milliseconds that isn't a watcher seam still starts a fresh session.
That rule comes from `reviewContinuity`, which Day sessions and the activity graph share, and changing it belongs with those views rather than in a display fix.

Leaving out only the seams was the first attempt.
It cleared most cells, but the remaining millisecond gaps still hatched a handful of busy hours on real captures.
A larger minimum, such as one minute, would also hide real short gaps in observation.
