## Context

A handful of clean rows cannot expose the same navigation problems as a day with thousands of captures.

## Goals / Non-Goals

Use the working workspace and its real controls without collecting, importing or replaying personal data.
Leave the existing reference images and palette unchanged.

## Decisions

Use an explicit development route and the in-memory demo client.
Generate fixed event boundaries and long labels from constants, with no current clock or random seed.
Run the full UI in the selected example so the forms and inspectors are the real ones, not copies.
Keep the scenario in the development URL when changing views.

## Risks / Trade-offs

Large inputs can make a development page slow.
Build only the selected sample and do not bundle the example generator with the production client.
Treat an unknown sample as the gallery, never as permission to use the live service.
