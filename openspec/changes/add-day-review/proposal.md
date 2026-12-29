# Proposal

## Why

A workday can contain hundreds of window switches. People need a short, trustworthy account of the day before deciding what belongs on a timesheet.

## What Changes

- Browse a device on a daily time ruler using a saved reporting timezone shared across views.
- Group consecutive active time into expandable app cards and distinguish idle time from missing data.
- Include a synthetic demo so contributors can evaluate the UI without sharing personal activity.
- Defer persisted entries, project reports, exports and model-generated summaries to later changes.

## Capabilities

### New Capabilities

- `day-review` — reconstruct and inspect one day of ActivityWatch activity locally.

### Modified Capabilities

None.

## Impact

Introduces a web client and a local read-only ActivityWatch adapter. No changes to watcher data or ActivityWatch installation.
