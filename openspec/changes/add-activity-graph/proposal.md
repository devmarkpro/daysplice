## Why

Reports show where time went, but not how the pieces connect.
A person can't see which apps and sites they keep moving between, which tools belong to the same way of working, or which tools they use on their own.
Issue #123 asks for a graph, similar to the graph view in note-taking apps, built from the same intervals as the rest of Reports.

## What Changes

- Add a Graph section to Reports (`#graph`) with apps and sites as nodes sized by active time and direct switches as links.
- Count a switch with the continuity rules that day ribbons and Focus already use, so idle, unknown, hidden and manual time break a link.
- Show projects and categories as optional nodes, with a shape for each kind of node and Color by category, project or tool.
- Let a person select a tool, a pair of tools or a group, open its local graph, inspect supporting intervals and return from Day to the same selection.
- Add traceable insights: most connected tools, most frequent switch pairs, quick visits, groups of tools used together, tools used on their own and unassigned tools beside classified work.
- Add explicit limits for visible tools and weak links, a tools table, a switches table, search, zoom and fit controls.
- Add `d3-force` to compute a deterministic layout in the client.

## Capabilities

### New Capabilities

- `activity-graph`: the tool graph derived from a report snapshot, its switch and insight definitions, and how a person explores it.

### Modified Capabilities

None.
Reports gains an eighth section without changing the existing sections, calculations or fragments.

## Impact

Client only.
The graph reads the report summary that Reports already loads, so it adds no request, contract version or server route.
New pure domain modules calculate the graph, the visible subset and the insights.
The client adds a lazy-loaded graph renderer chunk (ECharts `GraphChart` and `d3-force`).
Replaying the graph over time, ranges longer than 14 days and MCP access stay out of scope.
