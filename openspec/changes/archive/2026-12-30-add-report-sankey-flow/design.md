# Design: Range → Category → Tool Sankey flow (#21)

## 1. Pure domain flow construction & treemap parity (`src/domain/reportHierarchy.ts`)

- `buildReportSankeyFlow` calls `buildCategoryTreemap` internally so every node and link derives from the exact same category-and-attribution partition:
  - **Column 0 (`range:root`)**: Total filtered active duration (`treemap.totalActiveMs`) labeled with the active range preset (`Selected week`, `Selected day`, or `Custom range`).
  - **Column 1 (`cat:${cat.filterValue}`)**: One node per category in `treemap.categories` with its stable `color`, `durationMs`, `shareRatio`, and `percent`, linked from `range:root`.
  - **Column 2 (`tool:${attributionKey}` + optional `tool:__other_tools__`)**:
    - Aggregates each `attributionKey` globally across all categories so a tool used in multiple categories (e.g., `Code Studio` in `Development` 40m and `Research` 20m) renders as ONE `60m` right-column node with two distinct incoming links (`Development → Code Studio: 40m`, `Research → Code Studio: 20m`).
    - Foreground websites credit only their sanitized `site` host (`viaApps` metadata); manual entries without an app stay visible in their own `Unattributed` node whenever `unattributedMs > 0`.
    - When `!expandedOther` and named tools exceed `maxVisibleTools` (default `8`, leaving room for `Unattributed` when present) with at least `2` tail tools, tail tools group into ONE `Other (N tools)` node (`tool:__other_tools__`, carrying sorted `groupedTools`), and each category's links to tail tools sum into one `cat:${filterValue} → tool:__other_tools__` link.
- **Flow conservation invariants (Kirchhoff + Treemap parity)**:
  - `sum(links out of range:root) === root.durationMs === treemap.totalActiveMs`
  - For every Category node `C`: `incoming(C) === C.durationMs === outgoing(C) === treemapCategory(C).durationMs`
  - For every Tool node `T`: `incoming(T) === T.durationMs`
  - `sum(column-2 tool nodes) === treemap.totalActiveMs` (zero double counting)
- **Path highlight resolver (`computeSankeyHighlightSet`)**:
  - Selecting a **Category node** highlights `range:root`, that category, its outgoing links, and its connected tool nodes.
  - Selecting a **Tool node** (or `Other`) highlights `range:root`, every category feeding that tool, the connecting `root → cat` and `cat → tool` links, and that tool node.
  - Selecting a **Link (`cat → tool` or `root → cat`)** highlights that exact traced path (`root → cat → tool`).

## 2. Full-width ECharts Sankey, legible highlighting, dense labels, and accessibility

- **Read-only & privacy-safe**: Derived solely from `GET /api/v1/reports/summary` (zero server writes; refreshed automatically on Timeline Undo; zero private window titles, query URLs, or saved notes).
- **Legible path highlighting**: Active-path links render at high opacity (`0.88`) using their category's `--ds-color-*` token and selected nodes take an `--ds-accent-apricot` border; non-path links dim softly to `0.25` and non-path nodes to `0.7` with `--ds-text-secondary` labels (and `Other` uses `--ds-edge-strong` with a dashed `--ds-text-primary` border for `>= 4.5:1` contrast) so the whole diagram remains readable.
- **Dense labels & narrow screens**: Canvas height scales cleanly from `--ds-report-sankey-height` (`360px`) upward (`visibleTools * --ds-sankey-row-height + padding`, up to `1400px`) with `labelLayout: { hideOverlap: true }` so dense expanded flows stay clean, labels truncate cleanly with `overflow: "truncate"` + `"…"` on canvas and wrap cleanly (`overflow-wrap: anywhere`) in the accessible semantic flow table (`sankey-accessible-table`).
- **Canvas fallback, empty state, and Day-view return**: Empty ranges show an explicit empty state (`sankey-empty-state`); unavailable 2D canvas initializes eagerly (`!isCanvas2dAvailable()`) so `sankey-chart-fallback` and `sankey-accessible-table` both appear immediately; `Open in Day view` + `← Back to report` restores `sankeySelectedId` and `sankeyOtherExpanded` via `ReportUiSnapshot`.
