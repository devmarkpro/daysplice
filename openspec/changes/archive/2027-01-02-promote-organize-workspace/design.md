## Context

A person has to open Settings to check an automatic run and Reports to organize unassigned time.

## Goals / Non-Goals

Give Organize a dedicated workspace.
Keep existing approvals and manual choices intact.

## Decisions

Reuse the Autopilot component and the catalog tools on a date-free workspace route so setup and rollback have one implementation.

## Risks / Trade-offs

A new top-level visit can lose the previous calendar anchor, so store the return range in navigation history and guard unsaved settings.
