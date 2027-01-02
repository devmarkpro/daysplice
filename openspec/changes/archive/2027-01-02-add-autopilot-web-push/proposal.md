## Why

An open tab is required for desktop alerts, even when the local service finishes a scheduled job overnight.

## What Changes

- Request browser permission on that action only and do not enroll Demo, MCP or trigger-token callers.
- Send only an encrypted opaque reference, open the local run for inspection and never approve changes from the notification.
- Retry transient failures with a bounded delay, deduplicate deliveries and stop on explicit removal or expired subscriptions.

## Capabilities

### New Capabilities

### Modified Capabilities

- `autopilot`: Enroll a browser for closed-tab alerts.

## Impact

Offer separate per-browser enrollment and use the browser push service to deliver an encrypted, opaque reference to a fixed local result page.
See #180.
