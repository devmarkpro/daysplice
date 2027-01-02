## Context

A background watcher can run while the person is doing something else.
Adding its durations to the timeline would overstate the time spent.

## Goals / Non-Goals

Support new fields without changing the watcher registry or ordinary reports.
Keep the search and assignment preview local and scoped to the day in view.

## Decisions

Intersect matching events with visible active captures and merge overlaps before reporting time.
Use the current batch controls for a one-time rule so the person sees what will change and can undo it.
Keep point observations searchable without assigning them invented duration.
Keep external access separate from AI feature approval and require an explicit token scope.

## Risks / Trade-offs

Several values can occur during the same capture, so show distinct totals and explain that groups are not additive.
Withhold assignments for incomplete evidence instead of silently applying a partial match.
