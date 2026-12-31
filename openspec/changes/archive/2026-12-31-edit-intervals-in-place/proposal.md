## Why

Reviewing an interval in Reports currently requires a trip through Day to fix it (#72).
Week hides its edit action below the assignment controls and details.

## What Changes

Make Edit a primary action in the Week inspector and offer it beside report intervals.
Keep Day available for inspecting the surrounding activity.

## Capabilities

### Modified Capabilities

- `review-workspace`: Correct an interval in the workspace where the person found it.

## Impact

Use the existing local timeline read and revision-checked mutation routes.
No new service or data contract is required.
