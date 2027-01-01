## Why

On real captures some everyday macOS apps show a letter tile instead of their own icon.
Finder is the clearest case, because it lives in `/System/Library/CoreServices` and the local app lookup never looks there.
Every known miss also answers `404`, so the browser console prints one red error per missing icon on every page load and real problems get lost among them.
Issue #143 collects both.

## What Changes

- Search `/System/Library/CoreServices` and `/System/Library/CoreServices/Applications` for local app bundles, listing only their direct entries.
- Answer an icon miss with `204 No Content` instead of `404`, with the same security headers, so the browser logs nothing and the UI still falls back to its glyph.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-site-icons`: system app folders in the local lookup and a quiet miss response.

## Impact

Server icon lookup and route only, with no contract schema changes.
A miss cached before this change is retried within 24 hours, or straight away with **Refresh icon cache**.
