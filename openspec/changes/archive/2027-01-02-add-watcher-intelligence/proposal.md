## Why

A person who installs a new watcher should not have to wait for a Daysplice update to use its context (#169).
Today the inspector can show that context, but the AI packet cannot use it.

## What Changes

- Discover structured fields from the selected device and preselect eligible fields for session-based AI features.
- Let people narrow the selection and choose how to shorten a field before sharing it.
- Show exactly what the provider will receive and bind it to the existing preview and approval flow.

## Capabilities

### New Capabilities

- `watcher-intelligence`: Correlate bounded watcher observations with eligible work.

### Modified Capabilities

- `watcher-evidence`: Separate the inspection response from a minimized downstream projection.
- `ai-disclosure-policy`: Keep watcher choices and approval scope with the disclosure policy.

## Impact

Changes the AI contract, domain projection, local service, Demo, Data settings and Autopilot consent.
No ActivityWatch writes or new provider permissions.
