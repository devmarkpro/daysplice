# Day and week

Daysplice has four surfaces over the same data: **Day**, **Week**, **Reports**, and **Organize**. Day and Week are where you read and correct what the watchers recorded.

Switch between them from the header. Your date, range, device, timezone, project, category and **Observed** / **Edited** filters travel with you, so you do not reapply them.

## Observed and Edited

Two numbers describe the same day, and they are never added together.

- **Observed** is what the watchers recorded. Daysplice cannot change it. Idle time and missing coverage stay separate from active time.
- **Edited** starts from Observed and then applies your work. A correction replaces its original span. A manual entry wins over captured activity underneath it. Deleting a captured block hides it.

When a captured block moves, its original location is left as a marked gap until you restore it. A saved entry wins over a hidden span, which wins over observed activity. Every edit is reversible.

## Review a day

Busy days open in **Sessions**, and busy weeks open in **Overview**. Expand a session, or select a half hour, to see its activity. From there you can edit one interval, or choose **Inspect** to find it in **Intervals**.

In **Intervals**, choose a point on the Day strip and select **Edit** beside an interval. In the detailed Week grid, use **Jump** to skip to an hour.

`GET /api/v1/timeline?deviceId=...&date=YYYY-MM-DD` returns the same Observed timeline the screen shows.

## Make a correction

An interval updates as you type, but a draft is not saved until you commit it:

- **Entries**, **batches**, **Work Blocks** and **rules** wait for you to save or apply.
- Cancelling a draft leaves any name you created in the catalog.
- **Undo** reverses one change at a time.
- Filters search existing names, including archived ones, without creating anything.

If a change collides with an existing entry, Daysplice shows the conflict and waits for you to resolve it rather than guessing.

Changing only the category or project of a captured interval keeps its original app or site label.

## Create a project or category on the spot

Type part of a name in **Project** or **Category**. Choose a match, or select **Create** to add the name with a suggested color. Change the color later in **Projects & categories**.

Project answers "which effort?", category answers "what kind of work?". Either can be unassigned, and they are independent: moving work between projects does not change its category.

For repeated assignments, use **Rules** to preview the effect before applying a rule to history.

See [Organizing your time](organizing.md).

## Narrow down with the keyboard

Every gesture has a non-drag path. Blocks are real DOM elements, so they take focus and respond to keys.

- Drag a block to move it, or either edge to resize. The proposed start, end and duration are shown before you release.
- Exact time fields are available in the editor.
- `Tab` moves between blocks, `Enter` opens one, and `Escape` closes a draft without saving.

## Appearance

Open **Appearance** in the header, next to the theme toggle, to follow the system or choose light or dark mode. The [Daybreak design](../DESIGN.md#daybreak) uses the Glow accent by default. **Lagoon** restores the earlier teal, and you can keep whatever you had saved.

Pick the surface tone, accent color and day spacing. The browser remembers these locally, so they follow you between sessions on the same machine.

## On a phone

- Use **More** for longer ranges, the device picker, projects, rules and approvals.
- Tap the active time above Day to reach the full **Edited** or **Observed** breakdown.
- Open **Filters** for the color key, project and category.
- The review workspace keeps its dialog controls within reach, and the day strip stays put while you scroll.
