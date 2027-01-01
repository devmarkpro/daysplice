## MODIFIED Requirements

### Requirement: Category distribution ring with ranked legend and expandable Other
The Reports workspace SHALL display a category distribution donut ring centered on the filtered active total and active basis alongside a ranked interactive legend showing exact durations, shares computed before rounding, stable category color tokens, expandable Other grouping for dense category lists, and an accessible table fallback.

#### Scenario: Rendering category distribution and ranked legend totals
- **WHEN** a person chooses `Distribution` or `All sections` in `Reports` with categorized and unassigned intervals
- **THEN** the donut ring displays the centered `filteredActiveMs` total and basis while the ranked legend lists each category's stable color swatch, exact duration, and rounded share summing to `filteredActiveMs`

#### Scenario: Expanding dense categories from Other and drilling into supporting intervals
- **WHEN** a report contains more than six categories and a person activates `Expand Other` and then `Inspect intervals` on a category row
- **THEN** the `Other` slice expands into the remaining individual categories while conserving `filteredActiveMs`, and selecting a category opens its supporting intervals drawer

#### Scenario: Empty or canvas-unavailable fallback for category distribution
- **WHEN** a report has zero filtered active time or 2D canvas rendering is unavailable
- **THEN** an empty report shows an explicit empty-state message and an unavailable canvas displays a status fallback while keeping the ranked accessible legend fully interactive

### Requirement: Interactive range-to-category-to-tool Sankey flow with path highlighting and treemap parity
The Reports workspace SHALL render a full-width interactive Sankey diagram tracing filtered active time from the selected range through categories to apps, foreground websites, unattributed manual entries, and expandable grouped flows, conserving all totals without double counting, reconciling with the category treemap, highlighting any selected path while keeping other flows legible, and providing drill-down and a semantic flow table.

#### Scenario: Tracing range → category → tool flows with unattributed, repeated-app, and grouped flows reconciling to the treemap
- **WHEN** a person chooses `Time flow` or `All sections` in `Reports` with categorized websites, the same app used across multiple categories, manual entries without an app (`Unattributed`), and dense small tools
- **THEN** the Sankey diagram displays `range → category → tool` flows using each category's stable color token with exact durations and shares, repeated apps merge into one tool node with distinct category links without double counting, `Unattributed` and expandable `Other (N tools)` flows stay visible, and every category and tool total reconciles exactly with the Category Treemap

#### Scenario: Highlighting a single path legibly, inspecting supporting intervals, handling dense labels/empty states, and restoring state from Day view
- **WHEN** a person highlights a category, tool, or category→tool flow via the Sankey canvas, keyboard path controls, or accessible semantic flow table (including dense labels, narrow 390px layouts, empty ranges, or unavailable 2D canvas), opens a supporting interval in Day view, and activates `← Back to report`
- **THEN** the selected path highlights cleanly while surrounding flows stay legible, supporting intervals match the exact traced path without leaking private titles/URLs/notes, empty ranges show an explicit empty state and unavailable canvas auto-reveals the semantic flow table, narrow layouts stay free of page horizontal overflow, and returning restores the selected flow path and Other expansion state
