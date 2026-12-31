## Why

Selecting an interval can pause the timeline before the detail appears (#73).
Measure repeated clicks on the same busy week so a faster interaction cannot come from showing less activity.

## What Changes

- Exercise both views with a deterministic fake upstream and a built client.
- Reuse unchanged timeline work during selection and keep all intervals reachable.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: Select intervals on a dense timeline without recomputing every time label.

## Impact

The client and browser tests change.
The ActivityWatch adapter, storage, API and time accounting stay the same.
