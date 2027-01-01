## Why

On a phone, a long row of views and controls pushes the first session out of reach.
The active total comes after the entire day, and three implementations of the same switch have drifted apart.

## What Changes

- Show active time and a shortcut to the selected breakdown next to the Day controls.
- Keep frequent destinations within reach and move secondary controls behind a labeled action on phones.
- Share segmented controls across the app and give contributors an isolated development gallery.

## Capabilities

### Modified Capabilities

- `review-workspace`: find the first session, total and secondary controls on a phone.

## Impact

Issue #87 affects the React client, design guide and synthetic browser tests.
No new dependency, API, session grouping, paging or assignment behavior is required.
