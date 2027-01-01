## Context

A single capture can lack both a project and a category.
Adding those two durations would count it twice.

## Goals / Non-Goals

Make it easy to check the current Day or Week while preserving the device, basis and filters.
Do not suggest that idle time needs correcting or accept proposals automatically.

## Decisions

Put the queue behind an explicit control in the existing time dialog.
Use independent counts, with no combined total, and show one page of evidence at a time.
Group repeated explicit assignments by tool and field value rather than inferring intent from window titles.
Keep one-millisecond seams separate from longer gaps.
Pending proposals belong to the service rather than a date, so label their scope and open the existing approvals panel.

## Risks / Trade-offs

Filtering activity cannot establish which tool owned a gap.
Keep coverage independent of the project and category filters and say so in the queue.
