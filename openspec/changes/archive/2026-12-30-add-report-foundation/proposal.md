# Proposal: Define report totals, shared filters and drill-down (#17)

## Why

Milestone 05 introduces multiple visual reports (category distribution, weekly patterns, focus metrics, tool treemaps, Sankey flows, and CSV export). Without one shared calculation, filter contract, attribution rule, and drill-down return flow, separate charts can drift in how they treat Observed vs Edited time, browser websites vs apps, manual entries without an app, unassigned classifications, and missing coverage.

## What changes

1. **Shared pure domain report calculation (`src/domain/reports.ts`)**:
   - Compute deterministic report totals and breakdowns (`byCategory`, `byProject`, `byAttribution`, `byDay`, `intervals`) from the exact same `reconstructObservedTimeline` and `reconstructEditedTimeline` outputs used by Day and Week views.
   - Keep `Unknown` (missing/unconfirmed watcher coverage), `Unassigned` (active time without a project or category), and `Unattributed` (active time without an app or site, such as manual entries) strictly distinct, with exact millisecond conservation across every breakdown.
   - Attribute foreground browser intervals exclusively to their sanitized `site` host when web evidence is present (recording `viaApps` metadata) so browser time is never counted twice, falling back to browser `app` when absent/private and `Unattributed` for manual entries.
   - Enforce a tested maximum report range of 14 days (336 hours), matching ActivityWatch bounded read limits across standard and DST transition dates.
2. **Versioned API contract, server endpoint, client, and Demo parity**:
   - Add `GET /api/v1/reports/summary` (`src/contracts/reports.ts`, `fixtures/contracts/report-summary.v1.json`, `src/server/routes/reports.ts`, `DayspliceClient.getReportSummary`, `demoClient.getReportSummary`) enforcing the 14-day (336-hour) maximum range server-side with zero unintended SQLite writes.
3. **Shared Reports workspace, ECharts prototype, accessible table, and drill-down return**:
   - Add `Reports` to the shared `Day | Week | Reports` switcher in `DayReview.tsx`, sharing range, reporting timezone, device, project, category, and `Edited | Observed` filters via URL query parameters.
   - Prototype tree-shaken Apache ECharts (`echarts/core` + lazy-loaded chunk) paired with expandable `Other` grouping for dense labels, `prefers-reduced-motion` support, keyboard-focusable table/row controls synced with chart highlights, and an accessible semantic `<table>` fallback.
   - Let users drill down from any reported category, project, app/site/unattributed bucket, or day into its supporting source intervals (keeping private window titles, URLs, and notes hidden), open any supporting interval directly in Day view, and return to Reports with all filters and drill-down state restored.

## Out of scope

- Specialized charts in #18 (distribution ring + weekly heatmap), #19 (focus/distractions/context shifts), #20 (category treemap), #21 (Sankey flow), and #22 (CSV export), all of which build directly on this foundation.
