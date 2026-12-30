## ADDED Requirements

### Requirement: Category app and site treemap with tiny-tile grouping, total reconciliation, and table parity
The Reports workspace SHALL render a full-width nested category-to-tool treemap sized by attributed duration using stable category color tokens, grouping tiny tiles into an expandable sorted list, handling repeated tools across categories and unattributed manual entries while reconciling all parent totals, and providing keyboard drill-down and semantic table parity.

#### Scenario: Sizing nested category tiles, reconciling repeated apps and unattributed manual entries, and expanding grouped tiny tiles
- **WHEN** a person views the category treemap for a range containing categorized sites, the same app assigned to multiple categories, manual entries without an app (`Unattributed`), and multiple tiny tools below the grouping threshold
- **THEN** each category parent displays its stable color, label, and reconciled total equal to the sum of its nested tiles, repeated apps appear separately under each category with distinct totals that reconcile globally without double counting, manual entries appear under `Unattributed`, and activating an `Other (N tools)` tile or table button expands the grouped tiny tiles into a sorted interactive list conserving the parent total

#### Scenario: Keyboard category drill-down, long tool names, narrow layouts, and Day view return restoration
- **WHEN** a person drills into a category or tool via keyboard controls or the accessible nested treemap table (including with long domain/app names, narrow 390px viewports, empty ranges, or unavailable 2D canvas), opens a supporting interval in Day view, and activates `← Back to report`
- **THEN** long names truncate cleanly on tiles and wrap without horizontal page overflow in tables/lists, empty ranges show an explicit empty state and unavailable canvas falls back cleanly to the nested accessible table, supporting intervals match the exact `(category, tool)` slice without exposing private titles/URLs/notes, and returning restores the treemap category zoom and selected tile
