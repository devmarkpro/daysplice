## ADDED Requirements

### Requirement: Interactive range-to-category-to-tool Sankey flow with path highlighting and treemap parity
The Reports workspace SHALL render a full-width interactive Sankey diagram tracing filtered active time from the selected range through categories to apps, foreground websites, unattributed manual entries, and expandable grouped flows, conserving all totals without double counting, reconciling with the category treemap, highlighting any selected path while keeping other flows legible, and providing drill-down and a semantic flow table.

#### Scenario: Tracing range → category → tool flows with unattributed, repeated-app, and grouped flows reconciling to the treemap
- **WHEN** a person opens `Reports` with categorized websites, the same app used across multiple categories, manual entries without an app (`Unattributed`), and dense small tools
- **THEN** the Sankey diagram displays `range → category → tool` flows using each category's stable color token with exact durations and shares, repeated apps merge into one tool node with distinct category links without double counting, `Unattributed` and expandable `Other (N tools)` flows stay visible, and every category and tool total reconciles exactly with the Category Treemap

#### Scenario: Highlighting a single path legibly, inspecting supporting intervals, handling dense labels/empty states, and restoring state from Day view
- **WHEN** a person highlights a category, tool, or category→tool flow via the Sankey canvas, keyboard path controls, or accessible semantic flow table (including dense labels, narrow 390px layouts, empty ranges, or unavailable 2D canvas), opens a supporting interval in Day view, and activates `← Back to report`
- **THEN** the selected path highlights cleanly while surrounding flows stay legible, supporting intervals match the exact traced path without leaking private titles/URLs/notes, empty ranges show an explicit empty state and unavailable canvas auto-reveals the semantic flow table, narrow layouts stay free of page horizontal overflow, and returning restores the selected flow path and Other expansion state
