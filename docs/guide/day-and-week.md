# Day and week

Day and Week are where you read and correct what the watchers recorded.
Switch between them, Reports and the longer ranges from the header.
The date, device, project, category and basis you picked stay the same when you switch, so you don't set them twice.

## Observed and Edited

Every total comes in two versions, and Daysplice never adds them together.

- **Observed** is what the watchers recorded.
  You can't change it, and idle time and missing coverage stay separate from active time.
- **Edited** starts from Observed and applies your changes on top.
  A correction replaces the span it covers.
  A manual entry wins over the captured activity under it.
  Deleting a captured block hides it.

When you move a captured block, its original place shows a marked gap until you restore it.
Where edits overlap, a saved entry wins over a hidden span, and a hidden span wins over captured activity.

For example, say your editor was active from 09:00 to 10:00 and you add a meeting from 09:15 to 09:30.
Edited now shows 45 minutes of development and 15 minutes of meeting.
Move the meeting to Tuesday and Monday shows the whole hour of development again.
Observed stays the same the whole time.

## Open a date directly

| Link | Opens |
| --- | --- |
| `/day` | Today |
| `/day/2026-03-09` | A specific day |
| `/week/2026-03-09` | The week of that date |
| `/settings` | Settings |

Put `/demo` in front of any link to open the same view with invented data.
Back and Forward restore the view, date and filters, and older `?view=` bookmarks still work.

## Review a day

Busy days open in **Sessions**, and busy weeks open in **Overview**.
Expand a session or select a half hour to see what happened in it.
From there, edit one interval, or choose **Inspect** to find it in **Intervals**.

In **Intervals**, choose a point on the Day strip and select **Edit** beside an interval.
In the detailed Week grid, use **Jump** to go to an hour, and select a block to see its details.
On desktop, **Full width timeline** hides the summary so the timeline gets the whole row.

To see what each watcher recorded for an interval, open [watcher details](organizing.md#watcher-details).

## Correct an interval

Choosing a project or category for an interval applies right away.
Entries, batches, Work Blocks and rules wait until you save or apply them.
If you close a changed draft, Daysplice asks whether to keep editing or discard it.
**Undo** reverses one change at a time.

If a change would overlap another saved entry, Daysplice shows the conflict and waits for you to resolve it.
Changing only the project or category of a captured interval keeps its original app or site name.

## Create a project or category as you go

Type part of a name in **Project** or **Category**.
Choose a match, or select **Create** to add the name with a suggested color.
You can change the color later in **Projects & categories**.
If you cancel the draft, the new name stays in the catalog.
Filters search existing names, including archived ones, and never create anything.

For work that repeats, a rule is quicker than assigning each interval by hand.
See [rules](organizing.md#rules).

## Edit without dragging

Drag a block to move it, or drag either edge to resize it.
The new start, end and duration show before you let go.

Every drag has a keyboard alternative.
Focus a block and use these keys:

| Keys | Action |
| --- | --- |
| Alt+Up, Alt+Down | Move the block earlier or later |
| Alt+[, Alt+] | Move the start earlier or later |
| Alt+-, Alt+= | Move the end earlier or later |
| Enter | Save the change |
| Escape | Cancel the change |

Hold Shift as well for 15-minute steps.
On a Mac, Alt is the Option key.
The editor also has exact time fields, which work for entries too short to drag.

## Appearance

Open **Appearance** in the header to follow the system theme or pick light or dark.
The [Daybreak design](../DESIGN.md#daybreak) uses the Glow accent by default.
Choose **Lagoon** for the earlier teal, or keep the color you saved.
You can also pick the surface tone, accent color and day spacing.
Your browser remembers these choices.

## On a phone

- Use **More** for longer ranges, the device picker, projects, rules and approvals.
- Tap the active time above Day to jump to the full **Edited** or **Observed** breakdown.
- Open **Filters** for the color key, project and category.
