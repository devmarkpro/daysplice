# Preview what a local AI CLI would receive (#106)

## Why

The provider check in #105 sends a fixed ping.
Before a person uses their activity with a CLI, they need to see which data the CLI would receive and decide what to include.

## What changes

- Add Data and History to Settings beside Providers and MCP.
- Use the same local preview in Fastify and Demo, with a plain-language summary and the exact JSON available on request.
- Preserve private browsing boundaries when reconstructing Observed and Edited spans.
- Store a revisioned disclosure policy and run metadata in SQLite.
- Bind approvals to a short-lived preview and let the person remember a choice for a feature and provider.

## Scope

Preview and verification run locally.
Feature-specific model calls start with #107.
Unattended runs have separate consent in #113.
