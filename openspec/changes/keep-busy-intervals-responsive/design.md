## Context

`TimelineCardList` renders one memoized row per span, and each row has about twenty elements.
On a busy real day with several thousand captures the page held over a hundred thousand elements.
Chrome's metrics for switching to **Intervals** on that day were about 370 ms of script, 215 ms of style and 210 ms of layout, inside a task of about 1.5 s.
A checkbox click waited over 100 ms before its handler ran, and the DOM size caused most of it.
Several Day features find rows in the DOM: the strip jump by index, the landing after Find time and Week, focus after an edit and the scroll restore on Back and Forward.

## Goals

- Show a busy day's **Intervals** quickly and keep ticking a checkbox well under 100 ms.
- Keep every row reachable with Tab, find in page and screen readers.
- Keep every way of landing on a row working, including far down the list.

## Alternatives

### A. Render only the rows near the viewport

This removes most of the work, but rows outside the window don't exist.
Tab would stop at the last rendered row, find in page and a screen reader's reading would miss the rest, and every DOM lookup above would need a scroll-to-index path.

### B. `content-visibility: auto` on every row

Off-screen rows skip style, layout and paint, and stay in the DOM and the accessibility tree.
In a test on the busy day the switch fell from about 1.6 s to 0.6 s and clicks to 50 to 100 ms.
It also brings paint and layout containment, which clips a focus ring, a resize grip and the fixed project and category popup inside an expanded row.

### C. Containment for rows at rest, and stepped mounting (chosen)

Rows get containment only while nothing inside them needs to draw outside the row.
The remaining cost is React mounting thousands of rows, so a busy day mounts its first rows at once and the rest in steps that leave room for input between them.

## Decisions

### Which rows are contained

Only a busy day's rows are contained, and only once they have settled.
A row settles two frames after it mounts, so it lays out once first and the browser remembers its real height through `contain-intrinsic-size: auto`.
Without that, an off-screen row that never rendered counts as the estimated height, and a restored scroll position lands on a different row.
A smaller day has no containment at all, so it behaves exactly as before.
A settled row gets `content-visibility: auto` unless it is hovered, holds focus, is expanded, is being dragged, shows a drop marker, or carries the landing or conflict outline.
Those rows draw outside their box (the focus ring, the resize grips, the pickers, the marker) and are on screen anyway, so they lose nothing.

### Stepped mounting

A day with 400 rows or more mounts its first 120 rows, then 300 more after each commit in a transition scheduled with a zero timeout, so input runs between steps.
The selected row and the 40 rows after it always mount, so a landing from Find time, Week or the Sessions inspector finds its row in the same render.
Mounted rows stay mounted, so moving the selection up or clearing it doesn't pull rows out from under the reader.
When a saved scroll position waits on the list's first layout, every row mounts before the first paint, because the position only means something against the full list.
Later selections and the end of the steps don't restore it again.
A smaller day mounts everything at once, as before.

### Jumps far down the list

The strip jump selects the interval inside `flushSync` before it looks the row up, so the row it lands on is already in the page.
A far jump while the list fills in therefore mounts every row up to the target in one synchronous render, which costs more than a step but happens once.
The landing outline's time starts two frames after it is set, so a jump that blocks for a moment still shows the outline in full.

### What doesn't change

Every row ends up in the DOM within about a second, so Tab, find in page and screen readers reach the whole list once it fills in.
Batch selection works on row keys, so rows that mount later show their ticks.

## Risks

- A row's height is an estimate for its first frame, so the scrollbar moves a little while a busy day fills in. After that every row has its real height.
- Settling marks rows with an attribute React doesn't own, the way the strip marks a landed row.
- While a busy day fills in, find in page and the end of the list lag by up to about a second.
- Timings vary by machine, so the browser test asserts what mounts and when, and logs the timings instead of failing on them.
