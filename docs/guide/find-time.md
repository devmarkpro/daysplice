# Find time and review what needs attention

**Find time** answers "where is that interval?", and the review queue answers "what still needs a decision?".
Both are optional, and opening them changes nothing.

## Find an interval

Choose **Find time** in Day or Reports, or **Agenda** in Week.
On a phone, look for the clock in Day and Reports.

- Enter a start time to find the matching interval.
- Add an end time to see the totals for that range.
- Choose a row to see its original bounds and open it in the timeline.
- If a clock time happens twice, as when daylight saving ends, choose the earlier or later one.

The date buttons compare the matching active time with the busiest date in the range.
The ruler follows elapsed time, so a repeated hour gets its own place.
Use the arrow keys to move by a minute, or hold Shift to move by a second.
You can zoom to 60 or 15 minutes around the selection.

A blank area can mean nothing matched your filter.
The Unknown hatch appears only where ActivityWatch actually reports missing coverage.

In Edited, a manual entry can split a hidden interval into two pieces, and you can select each piece.

## Find work by watcher field

Choose **Find time → Watchers** in Day or Reports, or **Week agenda → Watchers** in Week.
Pick a watcher and a field, then search by value, such as a project name or a programming language.
Values can overlap, so the total counts each matching active interval once.
**Show capture** takes you back to the activity behind a row.

In a complete Edited day or week, **Preview assignment** shows what a one-time assignment would change, and **Apply** saves it.
It uses the same batch change and Undo as any other assignment.
It does not create a rule for future activity.

## Review queue

Open **Review queue** from Day's **Find time** dialog or from the **Week agenda**.
It groups time that may need a decision:

- Time without a project or category.
- Repeated assignments.
- Unknown coverage.
- Confirmed idle time.

The same interval can appear under several headings, so don't add the durations together.
Each reason is shown on its own, with no combined score.

Choose **Inspect** to see the original interval, or **Open session** in Day to check the work around it.
Pending agent proposals open in **Agent approvals**.
An Autopilot run that needs you opens its settings.

## Short Unknown gaps

A fraction of a second between two watcher captures is timing noise, not a break.
**Intervals** hides Unknown gaps shorter than one second by default, when they have no window data and don't cross midnight.
Folding never changes a total, and **Show gaps** brings the gaps back for your visit.

Change the limit in **Settings → Review**, from 0 to 60 seconds, where 0 folds nothing.
The CLI changes the same setting:

```sh
daysplice config set review.foldGapsUnderSeconds 5
```

Heatmaps hatch a bin only when it misses at least a second of coverage.
Tooltips and tables still show the exact Unknown time.
