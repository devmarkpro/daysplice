## Why

A person should be able to find work by a field their watcher supplies, see how much active time it covered and decide what to assign (#170).
External agents need a separate permission, not the inspection response.

## What Changes

- Add a local day report to Find time with field search, grouped totals, supporting captures and an explicit assignment preview.
- Add a bounded watcher read to both MCP transports under a new scope outside the default grants.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `watcher-intelligence`: Search and organize captured work with watcher conditions.
- `mcp-reads`: Independently authorize minimized watcher context.

## Impact

Reuses the existing local evidence reader, timeline, selection planner and batch operation.
Does not install persistent all-history rules or add raw inspection records to MCP.
