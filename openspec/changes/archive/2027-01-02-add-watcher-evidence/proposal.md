## Why

A person can install a new watcher and still see only the foreground window when reviewing an interval (#164).
They need the context without counting concurrent work as extra time.

## What Changes

- Add an on-demand, device-scoped inspection read for all local watcher types.
- Separate the events that explain the timeline from other activity and report incomplete reads.

## Capabilities

### New Capabilities

- `watcher-evidence`: Inspect typed watcher fields for one interval in a UI session.

### Modified Capabilities

None.

## Impact

The ActivityWatch adapter and the UI API gain a read path.
The existing timeline, rule fields, storage and agent disclosures stay unchanged.
