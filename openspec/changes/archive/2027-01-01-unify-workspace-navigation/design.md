## Context

Rules needs a date for its preview, while approvals needs the timeline available to inspect the effect of a change.

## Goals / Non-Goals

Keep range navigation and editing context separate.
Do not change session grouping, assignment precedence or approval permissions.

## Decisions

Keep the preview date local to Rules so trying another sample cannot navigate the underlying timeline or discard a draft.
Use the existing dialog and history handling for catalog and rule drafts.
Keep approvals in a bounded nonmodal region because a person can compare Week and Reports before undoing an approval.
Keep the existing Appearance dialog as the settings surface.

## Risks / Trade-offs

A long dialog can make the actions hard to reach.
Keep its title and close action together, let the body scroll and test keyboard dismissal with both clean and dirty drafts.
