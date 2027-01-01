## Why

A one-second capture can be smaller than a pixel on a full-day strip.
I propose a way to find that second or check a range by time, then open its original evidence without guessing where to tap.

## What Changes

- Add a shared time lookup and agenda to Day, Week and Reports.
- Let people inspect a range, zoom in and select an interval by keyboard or pointer.
- Show seven days together in Week and keep the existing grid and editor available.

## Capabilities

### Modified Capabilities

- `review-workspace`: inspect a time in context without changing the underlying activity.

## Impact

Issue #91 changes the client and adds a pure projection over existing timelines and reports.
It does not add reads, change session membership or introduce a separate edit path.
