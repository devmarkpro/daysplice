## Context

A day can have hundreds of short intervals, especially when the window watcher misses a second between applications.
A list alone makes it difficult to jump to a particular time.

## Goals / Non-Goals

Show the distribution of time and keep each interval available for inspection and editing.
Keep the original capture, the rules for grouping intervals and the fixed showcase examples intact.

## Decisions

Use the available height for Day and Week rather than a fixed maximum.
Keep separate scroll positions because a long day and its week rarely line up vertically.
A proportional day strip gives the user a way to skip over short intervals without dropping evidence.

Open the entry editor over the timeline rather than inserting it above the selected interval.
Use the existing catalog commands and select the ID returned by the service.
Creating a project and saving the entry are separate revisions, so cancelling the entry keeps the project available for reuse.

Store only appearance preferences in this browser.
Use the same color tokens for controls and charts so changing the theme doesn't require leaving a report.

Reports use the filtered totals for the selected range instead of the Day summary sidebar.
Showing both would put a single date next to a report that can cover several days.
Section links replace the current fragment so they don't add browser history entries with stale filters.

Escape cancels an uncommitted gesture or draft as described in `timeline-editing`.
Once a write starts, Escape cannot cancel the service request, so the editor stays open until the result is known.

## Risks / Trade-offs

A custom color may be unreadable against the selected surface.
Adjust the displayed accent for contrast and keep the original choice for the other mode.

A failed catalog request must not offer to retry the entry instead.
Keep the error with the open creation controls and preserve the draft.
