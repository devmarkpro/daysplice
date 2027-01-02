## Context

An empty catalog leaves nothing for Autopilot to assign, even when the same work repeats every day.

## Goals / Non-Goals

Organize a completed week in one reviewed batch.
Keep existing approvals and manual choices intact.

## Decisions

Reuse the naming disclosure and link approved groups to captures locally, then commit the reviewed names and overrides together.

## Risks / Trade-offs

Group labels alone cannot detect changed captures, so bind the preview to the selected intervals and current revision before applying it.
