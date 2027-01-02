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

A row gets `content-visibility: auto` with an intrinsic height unless it is hovered, holds focus, is expanded or is being dragged.
Those rows draw outside their box (the focus ring, the resize grips, the pickers) and are on screen anyway, so they lose nothing.

### Stepped mounting

A day with 400 rows or more mounts its first 120 rows, then 300 more after each commit in a transition scheduled with a zero timeout, so input runs between steps.
The selected row and the 40 rows after it always mount, so a landing from Find time, Week or the Sessions inspector finds its row in the same render.
When a saved scroll position waits to be restored, every row mounts at once, because the position only means something against the full list.
A smaller day mounts everything at once, as before.

### Jumps far down the list

The strip jump selects the interval inside `flushSync` before it looks the row up, so the row it lands on is already in the page.

### What doesn't change

Every row ends up in the DOM within about a second, so Tab, find in page and screen readers reach the whole list once it fills in.
Batch selection works on row keys, so rows that mount later show their ticks.

## Risks

- A row's intrinsic height is an estimate until it renders, so the scrollbar moves a little as rows mount or scroll into view. `auto` remembers each row's real height once it has rendered.
- While a busy day fills in, find in page and the end of the list lag by up to about a second.
- Timings vary by machine, so the browser test asserts what mounts and when, and logs the timings instead of failing on them.
