## Why

Back from Reports leaves the workspace instead of returning to Week in both Chromium and WebKit (#71).
View switches replace one history entry and the client only reads the URL on first load.

## What Changes

Give each workspace and report range its own path and restore that visit on Back and Forward.
Keep legacy bookmarks and the existing API contract.

## Capabilities

### Modified Capabilities

- `review-workspace`: Navigate by path while keeping filter changes and report jumps within a single visit.

## Impact

The regular and embedded servers already serve extensionless client routes.
No change to ActivityWatch reads or storage is needed.
