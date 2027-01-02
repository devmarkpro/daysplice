## Why

An interval can include several watchers even when the card shows a single application.
People need a way to inspect the original context without revealing it on every card (#165).

## What Changes

- Offer a local watcher inspector in Day and Week, with grouped events, timing and field values.
- Provide an offline example and explain incomplete evidence without changing the selected interval.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watcher-evidence`: Show sensitive details on demand in the review workspace.

## Impact

The dashboard client and its demo implementation use the same typed response.
No additional endpoint, storage or external service is needed.
