# Design: Category app and site treemap (#20)

## 1. Pure domain hierarchy & exact reconciliation (`src/domain/reportHierarchy.ts`)

- **Composite tile keys**: Each leaf tile is keyed by `${categoryFilterValue}::${attributionKey}` (for example, `cat-development::app:Code Studio` vs `cat-research::app:Code Studio`), guaranteeing:
  - The same app or site appearing across multiple categories gets distinct nested tiles under each parent category without ECharts node-ID collisions or cross-category merging.
  - Foreground website intervals credit only their sanitized `site` host (`attributionKind: "site"`, carrying `viaApp` metadata) without double-counting the browser app.
  - Manual entries without an app credit `Unattributed` (`attributionKind: "unattributed"`, `attributionKey: "unattributed"`, `label: "Unattributed"`) inside their assigned category (or `Unassigned`).
- **Tiny-tile grouping (`Other (N tools)`)**:
  - Inside each category node, leaf tiles are sorted descending by `durationMs`, named apps/sites before `Unattributed`, then lexicographically by `label`.
  - The top child (`index === 0`) is always kept directly visible. For `index >= 1`, a child qualifies as tiny when `index >= maxVisibleChildren` (default `6`) OR `totalActiveMs > 0 && child.durationMs / totalActiveMs < minTileShareRatio` (default `0.025`).
  - Grouping activates only when at least 2 children qualify as tiny (never creating a 1-item `Other (1 tool)` tile).
  - The synthetic `Other` tile stores `durationMs = sum(tiny.durationMs)`, exact pre-rounded `shareOfTotalRatio` and `shareOfCategoryRatio`, `groupedChildren: tiny` (sorted descending by duration), and `intervalIds` (all supporting interval IDs across the grouped tools).
- **Mathematical invariants**:
  - `sum(category.allChildren.durationMs) === category.durationMs`
  - `sum(category.visibleChildren.durationMs) === category.durationMs`
  - `sum(categories.durationMs) === totalActiveMs`
  - For every `attributionKey`, `sum(matching leaves across all categories) === report.byAttribution[attributionKey].durationMs`.
  - Shares (`shareOfTotalRatio`, `shareOfCategoryRatio`) are always computed from exact unrounded milliseconds before rounding (`Math.round(ratio * 100)`).

## 2. Full-width ECharts Treemap, keyboard drill-down, and table parity

- **Read-only & privacy-safe**: The treemap derives exclusively from `GET /api/v1/reports/summary` (zero server mutations; Timeline Undo refreshes it automatically). Long labels wrap cleanly in lists/tables (`overflow-wrap: anywhere`) and truncate cleanly with ellipsis inside canvas tiles while tooltips and detail headings show the full label without ever exposing raw window titles, full query URLs, or saved notes.
- **Full-width layout & category focus**: `CategoryTreemapSection` spans the full workspace width with keyboard-focusable category scope pills (`All categories` or any single category to zoom without relying on pointer clicks or canvas roaming).
- **Expandable small-group list**: Selecting an `Other (N tools)` tile on the canvas or activating `Expand N small tools` in the category strip/table opens a sorted inline list (`treemap-other-list`) showing every grouped tool's kind badge (`Site`, `App`, `Unattributed`), `via <Browser>` metadata, exact duration, `% of category`, `% of total`, and `Inspect intervals`.
- **Route to supporting intervals & snapshot restoration**: Clicking any leaf tile or parent category opens `<ReportIntervalsTable />` scoped strictly to that `(categoryId, attributionKey)` pair (or all intervals in that category/Other group) with `Open in Day view` and `← Back to report` restoring `treemapCategoryFilter` and `treemapSelectedTileKey` via `ReportUiSnapshot`.
- **Canvas-unavailable & empty states**: Empty ranges render an explicit empty state (`0m active`); unavailable 2D canvas renders a status fallback alongside the full keyboard-accessible nested table.
