# reports Specification

## Purpose

Provide one shared pure report calculation, bounded read-only API contract, Apache ECharts + accessible semantic table workspace, and interval drill-down/return flow so every visual report and export shares identical Observed/Edited totals, filters, non-double-counted app-vs-site attribution, and distinct Unknown, Unassigned, and Unattributed time accounting.

## Requirements

### Requirement: Shared report totals, attribution rules, and bounded range
The system SHALL compute activity reports from the shared Observed and Edited timeline reconstruction using shared range, timezone, device, project, category, and basis filters, keeping Unknown, Unassigned, and Unattributed time distinct, attributing browser websites without double counting the browser app, and enforcing a 14-day (336-hour) maximum range.

#### Scenario: Shared filters, non-double-counted site attribution, distinct uncertainty totals, and max-range enforcement
- **WHEN** a person queries or views a report for a chosen range (Selected day, Selected week, or Custom range up to 14 days / 336 hours) with device, reporting timezone, Observed or Edited basis, and optional project or category filters
- **THEN** category, project, attribution, and daily breakdowns each conserve exact `filteredActiveMs`, foreground website intervals credit only the sanitized site host (with browser `via` metadata) without double counting browser time, manual entries without an app appear under `Unattributed`, missing coverage stays in `Unknown` separate from active/unassigned/unattributed totals, Observed excludes manual entries and overrides, and ranges exceeding 14 days (336 hours) are rejected with `400 invalid-request`

### Requirement: Accessible report prototype, interval drill-down, and filter restoration
The Reports workspace SHALL pair tree-shaken ECharts visualization with a keyboard-accessible semantic table fallback, allow drilling down from any reported slice into its supporting source intervals without exposing private titles, URLs, or notes, and open any supporting interval in Day view with a return path restoring all report filters and drill-down context.

#### Scenario: Drilling down from report chart or table to Day view and returning with filters intact
- **WHEN** a person inspects a report in `Reports` view (using the ECharts prototype or keyboard-accessible table, including expandable Other grouping for dense labels), selects a category, project, site/app/unattributed row, or day to inspect supporting intervals, opens an interval in Day view, and activates Back to report
- **THEN** supporting intervals match the filtered slice without leaking raw window titles, query URLs, or notes, opening an interval navigates to Day view on that date with the interval selected while keeping active filters, and returning restores the Reports range, basis, project/category filters, active dimension, and drill-down selection
