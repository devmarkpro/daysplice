## Context

Reports know the total hidden time but cannot locate it within a day.

## Goals / Non-Goals

Distinguish hidden time from idle, unknown and filtered activity without exposing the original title or note.

## Decisions

Keep hidden coverage separate from the idle and unknown slices used by focus and heatmaps.
Use only local date, bounds and duration, and check the sum against each daily hidden total.
When the optional field is missing, show a notice rather than inferring hidden time from gaps.

## Risks / Trade-offs

Older clients with a strict parser may reject an additional field.
Only include the field when there is hidden time and the client requests the additional detail.
