# Reports

Reports answers questions about up to 14 days of activity and links every answer back to the intervals behind it.
For longer spans, the Month, Quarter, Year and Custom views show totals for up to 366 days.
Open `/demo/reports` to try it with invented activity, without connecting to ActivityWatch.

The range, time zone, device, project, category and basis you pick apply to every section.
Unassigned and unattributed time are shown on their own, never folded into something else.

## Sections

Reports shows one section at a time and opens with **Insights**.
Choose another section from the list, or **All sections** to see every chart on one page.
A link such as `/demo/reports/week/2026-03-09#focus` opens a section directly.

| Section | What it answers |
| --- | --- |
| **Insights** | Day ribbons show the order of intervals, **Focus rhythm** compares the same time of day across days, and **Compare periods** shows which projects or categories gained or lost time. |
| **Organize** | How much of the range has a project and a category, and which unassigned groups to organize next. See [Organizing your time](organizing.md#organize-unassigned-work). |
| **Narrative** | A written review of the range from your own AI CLI. See [Agents and AI](agent-and-ai.md#narrative-reviews). |
| **Distribution** | Where the time went, as a category ring and a duration list. |
| **Weekly pattern** | When you did each kind of work, as a heatmap by weekday and hour. |
| **Focus** | When you were focused, as a heatmap and daily lines. |
| **Tools** | Which apps and sites dominated each category, as a treemap. |
| **Time flow** | How the range divided into categories and then tools, as a Sankey chart. |
| **Graph** | Which apps and sites you switch between, and the groups of tools you work in. |
| **Breakdown** | Totals by category, project, app and site, or day, with the intervals behind each row. |

Select a category to filter by it, or inspect a heatmap cell or a Sankey path to reach its intervals.
Every chart has a table with the same numbers that works from the keyboard.
Charts don't animate when your system asks for reduced motion.

The demo has one week of data, so **Compare periods** offers a three-day example inside that week.

## Focus

Daysplice does not treat every app switch as a distraction, and a missing signal stays unknown instead of becoming a zero.
Open **Labels, thresholds & examples** in **Focus** to set what counts as a flicker, a short switch, a break and a focus run.
You can also mark categories as Focus or Distraction, and only Distraction categories count as distractions.
A worked example table shows how the current settings count a sample.

## Activity graph

Open **Graph** to see the apps and sites you switch between, the groups of tools you work in and the tools you use on their own.
Select a tool to see its own graph and the intervals behind it, or use the tools and switches tables from the keyboard.
The same data always gives the same picture, and changing a limit starts the remaining tools from their previous positions.

## Correct from Reports

In **Edited**, choose **Edit** beside a supporting interval to correct it without leaving Reports.
The dialog is the same one Day uses.

## Links and longer ranges

| Link | Opens |
| --- | --- |
| `/reports/day/2026-03-09` | Reports for one day |
| `/reports/week/2026-03-09` | Reports for the week of that date |
| `/reports/custom/2026-03-12/2026-03-14` | Reports for up to 14 days |
| `/month/2026-03` | Month totals |
| `/quarter/2026-Q1` | Quarter totals |
| `/year/2026` | Year totals |
| `/custom/2026-02-15/2026-03-20` | Totals for any range up to 366 days |

Put `/demo` in front of any link to open it with invented data.
The longer ranges show totals and breakdowns, not individual intervals.
Drill into a day, week, month or quarter from there, or choose **Open in Reports** for a Custom range of 14 days or less.

## Export

**Export CSV** downloads the rows you are looking at, with your current filters, not your whole history.
On a phone, the presets and the export control sit behind one control in **Custom**.
