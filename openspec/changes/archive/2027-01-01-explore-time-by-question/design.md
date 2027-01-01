## Context

Reports combines seven sections with a shared range and filters.
The time-order view also offers focus rhythm and period comparison.

## Goals / Non-Goals

Keep the first comparison close to the date and avoid mounting unrelated charts.
Keep the existing time calculations and chart libraries.

## Decisions

Use the existing URL fragments to select a section without adding browser history entries.
Keep All sections available for people comparing charts side by side in the same report.
Store the chosen section alongside the existing return snapshot so a trip to Day preserves context.
Keep the full breakdown available for unclassified days, where tool-level detail is more useful than an empty category split.

## Risks / Trade-offs

Switching questions can lose the selected range or drill-down if the report reloads.
Keep those selections with the workspace and exercise keyboard navigation, reload and return in the browser.
Always show active time and incomplete coverage notices before charts.
