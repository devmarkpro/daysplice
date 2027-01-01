## Why

Today I can add a project in an entry editor but have to leave a session to create one.
I propose letting people find or create projects and categories wherever they assign time, with one predictable color suggestion for each name.

## What Changes

- Search names, select an existing item or explicitly create a new one in the same field.
- Suggest a color from the existing palette and keep manual catalog choices.
- Use the same search in filters without writing to the catalog.

## Capabilities

### Modified Capabilities

- `projects-and-categories`: reuse a searchable picker across assignment, draft and filter workflows.

## Impact

Issue #112 changes the web client, shared palette helper and tests.
The existing service, demo adapter, storage format and permissions stay the same.
