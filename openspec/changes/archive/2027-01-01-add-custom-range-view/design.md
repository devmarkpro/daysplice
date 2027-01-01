# Design: Custom date range view with adaptive detail granularity (#68)

## Adaptive Granularity Thresholds & Visual Layout Rules

Every valid custom range (`1..366` local calendar days in `reportingTimeZone`, safe years `0002..9998`) maps deterministically through `selectAdaptiveRollupGranularity(dayCount)`:

| Span length (`dayCount`) | Tier | Auto granularity | Primary visual chart | Secondary contextual layer | Inspector drill-downs |
| --- | --- | --- | --- | --- | --- |
| `1..35` days (incl. single-day `start === end`) | **Short** | `day` (**Daily**) | Stacked daily column chart (`dense` when `> 16` days) | Single-day callout or active-day rhythm pills | **Open day in Day view**, **Open week in Week view** |
| `36..120` days (e.g. 6-week phase, Last 90 days) | **Medium** | `week` (**Weekly**) | Stacked clipped-ISO-week column chart | Compact **Monthly comparison strip** when spanning `>= 2` calendar months | **Open week in Week view**, **Open month**, **Open start day** |
| `121..366` days (e.g. half-year, YTD, cross-year) | **Long** | `month` (**Monthly**) | Stacked clipped-calendar-month column chart (whole-hour minimum 2h axis floor) | Compact **Monthly comparison strip** across intersecting months | **Open month in Month view**, **Open quarter**, **Open first week** |

### Auto vs Manual Granularity Override

- Switching date ranges resets the chart back to `Auto` (`recommendedGranularity`), while keeping `Color by` (`Category | Project`) and `Display` (`Charts + table | Table only`) persistent above loading boundaries.
- Users may explicitly switch between `Daily`, `Weekly`, and `Monthly` buckets for the current range (with an **Auto** badge showing when the active bucket matches the recommended tier, and a **Reset to Auto** button or clear `Manual` indicator when overridden).
- If a user switches a long span (`> 45` days) to `Daily` bars, the chart applies a horizontal min-width per column inside `.sharedChartPlotArea`'s existing `overflow-x: auto` container so bars remain legible and the page never overflows horizontally.

## Presets & Inline Validation

- Pure `computeCustomRangePresets(anchorDate)` computes 6 keyboard-accessible presets anchored to the current workspace date in the reporting timezone (`Last 7 days`, `Last 14 days`, `Last 30 days`, `Last 90 days`, `Previous month`, `Year to date`), each clamped to `0002-01-01..9998-12-31` and `<= 366` days.
- Native `<input type="date">` controls (`Custom start date`, `Custom end date`) remain mounted above loading/error boundaries and keep existing instant validation (`end < start`, invalid calendar dates, years outside `0002..9998`, or `> 366` days) inside `role="alert" data-testid="custom-range-error"`, plus a 1-click **Swap dates** recovery button when `end < start`.

## Privacy-Safe CSV Export & Reports Alignment

- `serializeRollupCsv` exports the active granularity (`day`, `week`, or `month`) rollup buckets with basis, reporting timezone, range bounds, coverage summary, device ID, active project/category filters, active/idle/unknown durations (`ms`, `minutes`, `formatted`), share percentage, and active days. It reuses `escapeCsvCell` from `src/domain/reportCsv.ts` for spreadsheet formula protection and never includes raw window titles, full URLs, notes, or rule patterns.
- Whenever elapsed range duration is `<= 336` hours (`14 * 24h`, matching Reports' exact DST-aware bound so 337-hour fall-back 14-day spans display a clear disabled explanation instead of navigating into an error), an **Open in Reports** button navigates to Reports preloaded with the exact custom `startDate..endDate`, preserving device, basis, and project/category filters for minute-level Focus / Treemap / Sankey analysis.
