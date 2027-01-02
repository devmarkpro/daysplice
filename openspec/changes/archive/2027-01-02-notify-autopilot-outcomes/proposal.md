## Why

Checking a settings page after every run defeats the purpose of automatic organization.

## What Changes

- Skip empty runs and route notices to their saved results without displaying private details on the desktop.
- Defer delivery and deduplicate a daily digest and individual outcomes across retries and tabs.
- Keep the in-app history available and never ask for permission on page load or in Demo.

## Capabilities

### New Capabilities

### Modified Capabilities

- `autopilot`: Choose how to hear about completed runs.

## Impact

Use the existing local results as the inbox and derive alert timing from the reporting clock, keeping browser permissions separate from Autopilot consent.
See #179.
