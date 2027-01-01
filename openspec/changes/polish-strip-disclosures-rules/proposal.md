## Why

A few small things look off in the working app.
The Day strip splits the visible hours into eight equal parts from the first capture, so its labels read 02:21, 04:42 and 07:03.
Seventeen disclosures use the browser's plain triangle, which doesn't match the other controls.
The Rules dialog puts **Add rule** and **Close** in the middle of its header.
Opening Rules from a week in Reports starts the preview on the Monday, even when that day has no activity.
The **Daily brief & standup** button's icon sits above its label and touches it, which showed up while checking real activity.
Issue #137 collects these.

## What Changes

- Align the Day strip to a clean local step (1 minute up to 12 hours) so each label sits at its true clock time, with at most eight labels.
- Give every `<details>` one shared disclosure style: a chevron that turns when open, a focus ring and a touch-size target, previewed in `/design/controls`.
- Keep the Rules header actions on the right, like **Done** in Projects & categories.
- Start the Rules preview on the reviewed day when it has activity, and otherwise on the latest day in the loaded range that does.
- Center icons in secondary buttons on their label with the same gap as the primary buttons.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: Day strip labels, the shared disclosure control and the Rules preview start date.

## Impact

Client and domain only, with no contract or route changes.
`dayOverview` widens the strip to whole steps, so segment positions shift slightly but the jump targets still cover the whole strip.
