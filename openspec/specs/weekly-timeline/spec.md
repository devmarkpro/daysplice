# weekly-timeline Specification

## Purpose

Display seven local dates on one shared aligned time grid using the exact same Observed and Edited calculations as Day view, preserve continuity when switching between Day and Week, distinguish overnight continuations from separate entries, and support cross-date move and resize editing with undo.

## Requirements

### Requirement: Display seven local dates on a shared time grid
The workspace SHALL offer a Day and Week view switcher that renders all seven local calendar dates (Monday through Sunday in the canonical reporting timezone) on one shared aligned time grid with sticky date headers and a sticky time ruler, reusing the exact daily Observed and Edited interval calculations without mutating Observed totals or ActivityWatch data.

#### Scenario: Sticky headers, sticky ruler, and Day-Week continuity
- **WHEN** a person switches from Day to Week, selects an interval on another date, scrolls, and switches back to Day and again to Week
- **THEN** the date headers and left time ruler remain visible while scrolling, the selected date, selected interval, and active view controls (`Edited`/`Observed`, device, mode) carry across both views, and each view restores its scroll position when returning until the selection changes

#### Scenario: Distinguish overnight continuations from separate entries
- **WHEN** a single manual entry or captured activity spans local midnight from one day into the next alongside two separate back-to-back entries touching midnight
- **THEN** the overnight entry renders linked continuation halves across both day columns with explicit continuation edges and labels and highlights both halves together on selection, while the two separate entries remain independent with no continuation linkage

#### Scenario: Exact daily and weekly totals across DST, dense weeks, narrow screens, and missing data
- **WHEN** the person inspects a dense seven-day week, a spring-forward (23h) or fall-back (25h repeated hour) DST week, a narrow 390 px screen, or a device with empty days or missing watchers
- **THEN** each day column's Observed and Edited totals match Day view to the exact millisecond, weekly Observed and Edited totals equal the exact millisecond sum of the seven days without ever summing Observed and Edited together, repeated DST hours render in distinct chronological slots without collision, narrow screens scroll dates horizontally behind the fixed time ruler with zero page-level overflow, and missing watchers or empty days remain honestly labeled

### Requirement: Move and resize entries across dates in Week view
The week view SHALL allow moving blocks between date columns while preserving elapsed duration and resizing blocks across midnight, with equivalent keyboard and exact date/time controls, live two-date previews, DST validation explanations, auto-scroll, and atomic undo.

#### Scenario: Cross-date move, midnight resize, DST validation, and reload consistency
- **WHEN** a person moves a saved entry or captured block to another date column or resizes an interval across midnight in Week view, previews the destination and conflicts, commits, reloads, and invokes undo
- **THEN** moving preserves exact elapsed duration across dates, resizing across midnight previews both affected dates, nonexistent or ambiguous DST local times are explained explicitly before saving, both Week and Day reflect the exact updated intervals with no duplicate or lost entries on reload, and undo atomically restores the prior state
