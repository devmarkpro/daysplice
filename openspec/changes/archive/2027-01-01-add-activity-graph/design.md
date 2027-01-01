## Context

See proposal.md for the motivation.
Reports already loads one report summary per range, device, basis and filter set.
That summary carries the filtered intervals with their tool, project and category, plus idle and unknown coverage.
Day ribbons and Focus already decide when two captures are directly linked through `reviewContinuity`.
Reports draws its charts with lazily loaded ECharts modules and pairs every chart with a table and a route to the supporting intervals.

## Goals / Non-Goals

**Goals**

- Derive the whole graph from the report snapshot in pure domain code, so the graph and the other sections can never disagree.
- Keep the layout deterministic and stable, so a reload, a screenshot and a test see the same positions.
- Give every visual answer a keyboard path through search, tables and the inspector.

**Non-Goals**

- Replaying the graph over time, ranges longer than 14 days and MCP access.
  The domain functions stay pure so a later server route or MCP tool can call them.
- Editing from the graph.
  Assignments keep their existing editors.
- Dragging nodes.
  Positions come from the layout, and a dragged node would snap back on the next data change.

## Decisions

### A Reports section, not a new workspace view

The graph answers a reporting question, so it lives in Reports at `#graph`.
It reuses the report read, the range presets, device, basis and filters, the return snapshot and the supporting-intervals drill-down.
A separate `/graph` view would need a second copy of that range model in the workspace shell and a new masthead entry.
We can promote it later if the graph outgrows Reports, without changing the domain model.

### Build the graph from the report snapshot in the domain layer

`buildActivityGraph` takes the summary's intervals, coverage spans, incomplete ranges, projects and categories.
It returns tool nodes, project and category nodes, directed switches, quick visits, groups and insights.
A server endpoint would also work and could later serve MCP and longer ranges.
For now the client already has the data, and a second calculation path would be the riskier option.

### One switch definition

A switch is a directly linked pair of captures with two different known tools.
`reviewContinuity` decides the link, so a one-millisecond watcher seam keeps it and a sub-second browser capture beside its own site disappears from the sequence.
Idle, unknown coverage, hidden spans, filtered-out captures and manual entries without a tool break it.
A capture split at midnight is one tool on both sides, so it never counts as a switch.
Day ribbons count switches per local day and skip a switch that lands exactly on midnight.
The graph describes the whole range and counts that switch once.

### Tool identity and time

A tool node uses the report's attribution key, so an attributed website replaces its browser without double counting.
Its time is the sum of its filtered intervals, so tool nodes plus unattributed time equal the filtered active total.
Manual entries without a tool are not tool nodes, but they still count toward project and category nodes.
The section states how much time that leaves out of the tool graph.

### Quick visits reuse the Focus threshold

A quick visit is a run of tool B, shorter than the brief switch threshold, directly between two runs of tool A.
The threshold comes from the Focus settings in the same report, three minutes by default, so both sections share one definition of brief.
We call it a quick visit and never a distraction, because a switch alone doesn't tell us why it happened.

### Deterministic groups

Groups come from a Louvain pass on the undirected switch counts, with nodes visited in a fixed order (longest time first, then key).
We compute them on the full tool graph, so display limits never change group membership.
A group needs at least two tools.

### Render with ECharts, lay out with d3-force

ECharts is already the chart stack for Reports, with shared theming, canvas fallback and a lifecycle hook.
Its `GraphChart` draws nodes, links, labels, tooltips and hover adjacency on a canvas, which suits a few hundred nodes.
Its own force layout repels every pair of nodes on every step, has no collision force and seeds positions with `Math.random`, so we don't use it.

`d3-force` lays out the visible nodes in the client with a Barnes-Hut charge, link, collision and centering forces.
Its fixed-seed generator and phyllotaxis start make the result deterministic for the same input order.
We run a fixed number of ticks synchronously and pass the positions to ECharts with `layout: "none"`.
When the visible set changes, surviving nodes start from their previous positions so a person keeps their bearings.
Layout stays in the client because `src/domain/` has no dependencies and positions are presentation.

WebGL renderers such as sigma.js or cosmos.gl handle tens of thousands of nodes, and cosmos.gl runs its layout on the GPU.
They need WebGL, a second chart stack and, for cosmos.gl, a separate label overlay, and GPU layouts differ between machines, which makes screenshots unstable.
A 14-day graph stays in the hundreds of tools, and the visible set is capped at 400.
If a realistic graph above that cap can't pan and zoom smoothly, we should revisit a WebGL renderer behind the same adapter.

Only `EChartsActivityGraph.tsx` imports the graph chart and only `activityGraphLayout.ts` imports `d3-force`.

### Shapes, colors and labels

Tools are circles, projects are squares like their swatches, and categories are diamonds because circles already mean tools.
A tool takes the color of the category or project with the largest share of its time, or its stable tool color.
The tooltip and inspector show the full mix, so a split tool is never represented by color alone.
Switch links are solid and scale with the switch count, while assignment links are dashed and scale with assigned time.
Labels show for the largest tools, the selection and its neighbors, and ECharts hides overlapping labels.

### Camera and input

Dragging pans and the buttons zoom in, zoom out and fit.
Ctrl or Command with the scroll wheel, or a trackpad pinch, zooms at the pointer.
A plain scroll over the graph keeps scrolling the page, because Reports is a long page and a graph that captures the wheel would trap the person.
On touch screens the graph also accepts pinch, and its height leaves room to scroll past it.

## Risks / Trade-offs

- [A dense week turns into a hairball] → Show the 50 longest tools by default, offer a minimum switch count and state what the limits leave out.
- [Layout cost grows with "All tools"] → Cap the visible set at 400 tools, memoize the layout by visible set and measure the dense synthetic week.
- [A dominant color hides a mixed tool] → Show the mix in the tooltip and inspector and explain the rule in the legend.
- [Groups change with filters] → Say that groups describe the filtered range, and keep them deterministic for the same input.
- [The graph and day ribbons report different switch totals around midnight] → Document the range-level rule in the design guide and the section help text.
- [Canvas is unavailable] → Keep the tables, inspector and insights complete, as the other report charts do.
