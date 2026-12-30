## ADDED Requirements

### Requirement: Category distribution ring with ranked legend and expandable Other
The Reports workspace SHALL display a category distribution donut ring centered on the filtered active total and active basis alongside a ranked interactive legend showing exact durations, shares computed before rounding, stable category color tokens, expandable Other grouping for dense category lists, and an accessible table fallback.

#### Scenario: Rendering category distribution and ranked legend totals
- **WHEN** a person opens `Reports` with categorized and unassigned intervals
- **THEN** the donut ring displays the centered `filteredActiveMs` total and basis while the ranked legend lists each category's stable color swatch, exact duration, and rounded share summing to `filteredActiveMs`

#### Scenario: Expanding dense categories from Other and drilling into supporting intervals
- **WHEN** a report contains more than six categories and a person activates `Expand Other` and then `Inspect intervals` on a category row
- **THEN** the `Other` slice expands into the remaining individual categories while conserving `filteredActiveMs`, and selecting a category opens its supporting intervals drawer

#### Scenario: Empty or canvas-unavailable fallback for category distribution
- **WHEN** a report has zero filtered active time or 2D canvas rendering is unavailable
- **THEN** an empty report shows an explicit empty-state message and an unavailable canvas displays a status fallback while keeping the ranked accessible legend fully interactive

### Requirement: Weekly category heatmap with explicit bin size, mixed-cell details, and interval drill-down
The Reports workspace SHALL render a day-by-time category heatmap aligned to `reportingTimeZone` with selectable explicit bin sizes (60 minutes and 30 minutes), stable category colors, diagonal hatch styling for Unknown coverage, mixed-category cell markers and breakdowns, a keyboard-accessible table equivalent, and a direct route from any cell to its supporting intervals in Day view.

#### Scenario: Switching explicit bin sizes while conserving totals
- **WHEN** a person toggles the weekly category heatmap between `60m bins` and `30m bins`
- **THEN** the header states the active bin size and timezone, and cell durations conserve exact `filteredActiveMs`, `idleMs`, and `unknownMs` across standard, midnight-crossing, and DST transition days

#### Scenario: Inspecting a mixed-category or Unknown-coverage cell via chart or keyboard table
- **WHEN** a person inspects a mixed-category cell or an Unknown-coverage cell (including via `Table only` mode or `Show time-bin table`)
- **THEN** mixed cells display a `+` marker and full per-category durations and shares alongside Active/Idle/Unknown coverage, and Unknown cells remain visually distinct with diagonal hatch styling and explicit Unknown duration

#### Scenario: Navigating from a heatmap cell to Day view and restoring report state
- **WHEN** a person activates `Open in Day view` on a supporting interval inside a selected heatmap cell and later activates `← Back to report`
- **THEN** Day view opens on that interval's local date with the interval selected while omitting private titles/URLs/notes from the report, and returning restores the report filters, bin size, and selected cell

#### Scenario: Handling partial coverage, absent coverageSpans, or unavailable canvas in the heatmap
- **WHEN** upstream reads are incomplete, `coverageSpans` is omitted by a v1 producer, or 2D canvas is unavailable
- **THEN** partial-coverage warnings remain visible with a retry action, absent `coverageSpans` degrades gracefully without error while plotting active bins, and unavailable canvas renders a status fallback alongside the keyboard-accessible time-bin table
