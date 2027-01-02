# Reports

Reports answers questions about a range, starting with one question at a time. Open `/demo/reports` to explore sample activity without connecting to ActivityWatch.

## Ranges

| Path | Range |
| --- | --- |
| `/day` | Today, or a specific date |
| `/week/2026-03-09` | A calendar week |
| `/month/2026-03` | A month |
| `/quarter/2026-Q1` | A quarter |
| `/year/2026` | A year |
| `/custom/2026-02-15/2026-03-20` | Long-range rollup, up to 366 days |
| `/reports/custom/2026-03-12/2026-03-14` | A detailed report range |

Prefix any path with `/demo` for the synthetic workspace. Back and Forward restore the view, date and filters, and existing `?view=` bookmarks still work.

The same range, timezone, device, project, category and Observed/Edited selection apply everywhere. Unattributed time is shown explicitly rather than being folded into something else.

## Sections

Reports opens with one question. Choose a section such as **Focus** or **Tools**, or use **All sections** to put every chart on one page. A link such as `/demo/reports/week/2026-03-09#focus` opens a section directly.

| Question | View |
| --- | --- |
| Where did my week go? | Category distribution ring and duration list |
| When did I do each kind of work? | Weekly category heatmap |
| When was I focused? | Focus heatmap and daily lines |
| Which tools dominated each category? | Treemap with apps and sites nested inside categories |
| How did my time divide across tools? | Sankey from range to categories to apps or sites |

Select a category to filter and see its share. Inspect a heatmap cell or a Sankey path to reach the intervals behind it.

Every chart has a keyboard-accessible table with the same numbers and a route to the underlying intervals. Charts carry units and no chart animates for people who ask for reduced motion.

## Rhythm and comparison

- **Day ribbons** show the order of intervals.
- **Focus rhythm** compares the same time of day across days.
- **Compare periods** shows which projects or categories gained or lost recorded time.

The demo has one week of data, so its comparison offers a three-day example within that week.

## Activity graph

Open **Graph** to see which apps and sites you switch between, the groups of tools you work in, and the tools you use on their own. Select a tool for its local graph and supporting intervals, or use the tools and switches tables from the keyboard.

Layout is deterministic: the same data gives the same picture, and positions stay stable when you change the limits.

## Focus and distraction

Daysplice does not infer distraction from every app switch. Focus labels, thresholds and counting examples are defined before a metric ships. A missing signal stays unknown rather than being guessed.

## Editing from Reports

In **Edited**, choose **Edit** in the Week inspector, or beside a supporting interval, to make a correction without leaving your view. The dialogs are the same ones Day uses.

## Export

On phones, expand the presets and export control in **Custom** for shortcuts, CSV downloads and eligible reports ranges. A CSV export contains the filtered rows you are looking at, not the whole history.

Long ranges up to 366 calendar days are aggregate-only: they return totals and breakdowns, not per-interval rows.
