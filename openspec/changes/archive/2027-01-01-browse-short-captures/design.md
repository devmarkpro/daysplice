## Context

The existing list shows 16 items at a time, but a single item can contain hundreds of quick switches.

## Goals / Non-Goals

Keep exact evidence available without making the user scroll through every switch.
Preserve the distinction between a one-millisecond watcher gap and a captured interval.

## Decisions

Keep the existing disclosure and page its children in groups of eight.
Use the same keyboard controls for ordinary lists of 16 and expanded bursts of eight.
Use a number field instead of a long menu of page choices.
Pagination changes only the rows shown, so the batch plan still covers the original selection.

## Risks / Trade-offs

An edit may shorten a list.
Clamp the visible page to the new item count and keep per-group state separate.
Test an exact edit and a read-only inspection on the last page.
