# Find time and review what needs attention

Two tools answer "where is that interval?" and "what did I forget?". Both live in Day and Reports, and both are optional.

## Find an interval

Choose **Find time** in Day or Reports, or **Agenda** in Week. On a phone, look for the clock in Day and Reports.

- Enter a start time to find the matching interval.
- Add an end time to check the totals for that range.
- Choose a row to see its original bounds and open it in the timeline.
- If the clock repeats, choose the earlier or later occurrence.

The date buttons compare matching active time with the busiest date in the range, and their accessible names include the duration. The ruler uses elapsed time, so repeated hours have distinct positions. Zoom to 60 or 15 minutes around a selection without enlarging short captures relative to their neighbours.

A blank area can mean there was no match for the filter. The Unknown hatch only appears where the source actually reports unknown coverage.

## Review queue

Open **Review queue** in Day's **Find time** dialog or the **Week agenda**. It groups what may need a decision:

- Time without a project or category.
- Repeated assignments.
- Unknown coverage.
- Confirmed idle time.

The same interval can appear under several headings, so do not add the durations together. Reasons are shown separately; there is no combined score or warning count.

Choose **Inspect** to see the original interval, or **Open session** in Day to check the surrounding work. Pending agent proposals appear separately with their own scope. Nothing changes just by opening the queue.

## Hidden coverage

A manual entry can divide an interval that Observed does not show. The dashboard asks for the dates, bounds and durations of those hidden pieces with `x-daysplice-hidden-coverage: 1` on report summaries. Without that header the service returns the original report shape, so adding the header exposed nothing new to anyone else.

## Short Unknown gaps

A fraction of a second between two watcher captures is timing noise, not an interruption. By default, Unknown gaps of one second or less are folded into their neighbours. Set `review.foldGapsUnderSeconds` to change the threshold, up to 60 seconds, or to `0` to turn folding off.

```sh
daysplice config set review.foldGapsUnderSeconds 5
```

Heatmaps hatch a bin only when it misses at least one second of coverage, because shorter gaps are timing between captures. Tooltips and tables still show the exact Unknown time.
