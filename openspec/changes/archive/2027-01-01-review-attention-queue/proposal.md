## Why

A person may want to check a gap or an assignment without treating every unassigned minute as a mistake.
I propose an optional list that leads to the evidence and leaves every decision to the person reviewing it.

## What Changes

- Add a review queue to Find time and the Week agenda.
- Separate unassigned projects and categories, repeated explicit assignments, idle time, unknown time and watcher seams.
- Link to the original interval, session or pending proposal preview without applying changes.

## Capabilities

### Modified Capabilities

- `review-workspace`: inspect selected activity and pending proposals without changing the review scope.

## Impact

Issue #93 uses the loaded review data and existing proposal count.
There are no new requests, permissions, storage or mutation commands.
