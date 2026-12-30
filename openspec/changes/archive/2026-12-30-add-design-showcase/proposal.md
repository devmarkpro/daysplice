# Proposal

## Why

The design guide describes a selected block, but we can't check how it looks next to a keyboard focus ring or whether both handles fit at 390 px. For [issue #3](https://github.com/devmarkpro/daysplice/issues/3), I propose we review one synthetic day and week at all three guide widths before we build the live timeline.

## What Changes

- Give contributors a local design showcase they can open without ActivityWatch. Keep the service status page available.
- Use shared tokens for color, typography, spacing, focus and motion. Show the same categories in timeline blocks, filters and a chart legend.
- Let reviewers select a block, inspect both resize handles and compare dense, sparse and incomplete coverage. Make loading, empty and offline states easy to reproduce.
- Check keyboard use, contrast, reduced motion and 200% zoom. Record approved day and week images at 1440, 1024 and 390 px and document how to update them.

## Capabilities

### New Capabilities

- `design-showcase` lets contributors inspect and compare repeatable visual examples using synthetic data.

### Modified Capabilities

## Impact

The React client, shared styles, Playwright checks and design guide will change. The showcase needs no new service endpoint or runtime dependency. Live reads and the demo that reconstructs a day stay in `add-day-review`. Saving edits and building reports stay in their own milestones.
