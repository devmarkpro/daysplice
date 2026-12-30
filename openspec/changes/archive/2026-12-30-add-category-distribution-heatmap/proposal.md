# Proposal: Visualize category distribution and weekly activity patterns (#18)

## Why

People reviewing their week need fast answers to two core questions right after seeing their total active time: **where did time go?** (category distribution with shares and expandable tail) and **when did each kind of work happen?** (a weekly day-by-time category heatmap showing dominant categories, mixed-category bins, missing coverage, and a direct route back to the supporting intervals).

## What changes

1. **Pure domain distribution & heatmap binning (`src/domain/reportPatterns.ts`, `src/domain/reports.ts`)**:
   - Extend `computeActivityReport` and `reportSummaryResponseV1Schema` with optional privacy-safe `coverageSpans` (`idle` and `unknown` local-day-clipped ranges) so the heatmap shows exact per-bin Active, Idle, and Unknown coverage.
   - Implement `computeCategoryHeatmap` with explicit selectable bin sizes (`60` minutes and `30` minutes), aligned local day rows and local wall-clock columns in `reportingTimeZone`, exact DST 23h/25h conservation, dominant category resolution, explicit `mixed` multi-category breakdown per cell, and supporting interval ID links.
2. **Category Distribution Ring (`src/client/reports/CategoryDistributionRing.tsx` + lazy ECharts `PieChart`)**:
   - Donut ring displaying centered total duration + active basis, stable category color tokens from `src/client/styles/tokens.css`, ranked interactive legend with durations and pre-rounded percentages, expandable `Other` grouping for >6 categories, keyboard focus highlight sync, and `Table only` accessible fallback.
3. **Weekly Category Heatmap (`src/client/reports/WeeklyCategoryHeatmap.tsx` + lazy ECharts `HeatmapChart`)**:
   - Aligned day × time-bin heatmap with explicit `60m` / `30m` bin selector, consistent category colors, diagonal hatch decal for Unknown coverage, explicit visual marker + full breakdown for mixed-category cells, rich tooltip (time range, category breakdown, coverage), keyboard-accessible cell inspector, semantic table equivalent, and direct `Open in Day view` navigation preserving `← Back to report` filter restoration.

## Out of scope

- Focus/distraction/context-shift metrics (#19), tool treemap (#20), Sankey flow (#21), and CSV export (#22).
