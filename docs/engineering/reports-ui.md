# Reports UI decisions

This page records how each Reports section resolves its own trade-offs: what to lead with, what never to merge and how drill-down returns.
Start with [DESIGN.md](../DESIGN.md) for the principles and [UI feature decisions](ui-features.md) for Day, Week and the review workspace.

The [charting rules](#charting-rules) apply to every section below.

## Reports workspace

Start with day ribbons and mount only the selected question unless the person chooses **All sections**.
Keep existing section fragments and use `#all` for the combined report.
Use `#narrative` for the written review, with the same expandable panel as Week and longer ranges.
Show aggregate coverage, citations next to the text and a shared pair of Markdown actions. Keep the preview separate from generation.
Choosing a question replaces the current fragment without adding a history entry.
Preserve the section with the table and interval selections when returning from Day.
When all the time is unassigned, offer the apps and sites breakdown from Distribution.

On phones, put active time and incomplete coverage notices first and move secondary metrics below the primary content.
Keep the Custom dates visible and put presets, granularity and export behind one labeled control.
Keep the desktop header available so changing appearance doesn't require scrolling away from a chart.

**Insights** answers three questions about the selected device, filters and basis.
The [examples](../images/report-insights.webp) use the sample rules in `/demo`, not personal activity.

- **Day ribbons:** Which switches did the hourly heatmap hide?
  Each row covers a local day from midnight to midnight, including 23 or 25 hours when clocks change.
  A switch needs two adjacent active intervals with different known values for the selected color key.
  White space can include filtered or hidden activity, so we only label it as missing when neither applies.
  Select a date to inspect short intervals without hitting a tiny block on a phone.
- **Focus rhythm:** How did the same time of day compare across days?
  The solid line connects adjacent medians with at least three scored days each.
  The band spans the 25th to 75th percentiles, and hollow points represent one or two samples.
  The dashed line shows one day using the same focus settings and bin size as the heatmap.
  Missing scores never become zeroes.
- **Compare periods:** What changed for a project or category?
  Only opening this view requests the previous equal number of local dates, subject to the same 336-hour limit.
  Both reads must use the same revision, device, time zone, basis and filters.
  The paired bars show recorded duration and the lines show how those durations accumulated through each period.
  No recorded history means no comparison, and a zero baseline has no percentage change.

**Organize** answers how much of the range has a project and a category, and turns the rest into rules.
It always uses Edited time and follows the project and category filters, so it matches the Unassigned summary card.
That card offers **Organize unassigned time** whenever its total isn't zero.
Filter by an Unassigned project to organize only the time without one.

- A 100% meter splits the time into **Organized**, **A rule can assign** and **Needs a manual choice**, and the legend names each part with its duration, so color never carries meaning alone.
  Saved entries, private browsing and fields cleared by hand need a manual choice, and no group counts them.
- Each group is a card: an app or site icon, or a folder for a title word, the kind and capture count, the duration and a thin bar with its share of the assignable time in the same gray as the meter's middle part.
  Below it, the rule reads as one line on wide cards: **When** and the condition chip, then Project, Category and **Review rule**.
  Under 560 px of card width the icon column folds away and the controls stack at full width.
- **Review rule** stays enabled without a choice.
  Pressing it says what is missing and focuses Project, because a disabled button hides why.
  With a choice it becomes the primary button and opens the rule builder with the rule added last, its name focused and the report range as the dry run.
- After the rule applies, the builder closes and a status in Organize names the rule with **Undo** and takes focus.
  It only shows while the timeline is still at the revision that rule made.
  After Undo, focus moves to the section heading.
- Sample titles render only when a person opens **Sample captures**.
  Nothing in Organize leaves the machine unless the person approves an AI names preview.
- **Name new projects and categories** sits between the meter and the groups, with the soft accent and the sparkle used for the inline session title.
  Keep that light off the meter and the share bars, so a suggestion never reads as data.
  **Suggest names** and **Send and get names** share one place, and **Cancel** keeps its own place through every step, so a late click never lands on Send.
  The preview, notes and errors line up with the heading text and drop the indent under 480 px of panel width.
- A suggested name sits on its group's card, above the rule line, with the rationale, **Create and review rule** and **Dismiss**.
  Both are secondary buttons, because a card can hold two suggestions beside **Review rule**.
  Under 560 px of card width the buttons stack at full width.
  After a send, a status says how many names wait on the groups below, because they are often below the fold.

## Charting rules

Give dense treemaps and flow diagrams a full-width view.
Let people switch views while keeping filters.
Each chart needs a question, units, a readable legend, a keyboard-accessible detail view, a table alternative and a route to the underlying intervals.

- Show duration alongside percentages. Compute before rounding. Explain “Other” and allow expansion. For flows, every parent total must reconcile with its children.
- Keep day order, time scale and timezone aligned across heatmaps. Explain the bin size and any mixed-category cell. A tooltip should include its range, category breakdown and coverage.
- Use straight lines or bounded interpolation for counts. Never draw a negative count or bridge missing observations. Only show a written insight that can be traced to the displayed values.
- Channel the reference reports through hierarchy, legibility, color consistency and exploration. Use invented data and original assets in public examples.

In the Reports foundation (#17), `Day | Week | Reports` shares range, device, reporting timezone, project, category, and `Edited | Observed` filters via URL query parameters over a full-width single-column workspace (`ReportsWorkspace`). Five distinct summary cards separate **Total / Filtered active** (apricot-bordered with `Edited` / `Observed` pill), **Unassigned active** (missing project or category), **Unattributed active** (manual entries or spans without app/site), **Idle**, and diagonal-hatched **Unknown coverage** (never merged into active, unassigned, or unattributed time). Foreground websites credit exclusively their sanitized `site` host (showing `via <Browser>` metadata) without counting browser time twice, while private/unmatched browser intervals fall back to the browser app name. The Apache ECharts prototype (`src/client/reports/EChartsBarPrototype.tsx`) uses tree-shaken `echarts/core` modules in a lazy-loaded chunk (<500 kB), reads shared tokens from `src/client/styles/tokens.css`, adapts grid margins below 460 px, disables animations under `prefers-reduced-motion`, collapses dense lists (>7 rows) into an expandable `Other (N items)` group, and pairs every chart with a keyboard-accessible semantic `<table>` (`Chart + table` / `Table only` toggle) synced to ECharts highlights. Selecting any bar or row opens the inline **Supporting intervals** drawer (omitting raw window titles, URLs, and notes) with `Open in Day view` navigation and a `← Back to report` banner in Day view that restores range, filters, basis, active dimension, and drill-down selection.

In category distribution and weekly activity patterns (#18), `ReportsWorkspace` leads with two visual sections directly below the totals strip:

- **Category distribution (`CategoryDistributionRing` + lazy ECharts `PieChart`)**: Answers *"Where did time go?"* with a donut ring centered on `filteredActiveMs` and basis (`Edited` / `Observed`), paired with a ranked interactive table legend using each category's stable `--ds-color-*` token (neutral gray for `Unassigned`). Every slice sums exact milliseconds before computing `shareRatio`, and display percentages round independently per row (so the `Other` slice sums the exact unrounded millisecond remainder before rounding, keeping exact duration conservation even when rounded integer percentages vary by ±1%). Lists exceeding six categories collapse into an expandable `Other (N items)` row; keyboard focus highlights synced slices and activates supporting-interval drill-down.
- **Weekly category heatmap (`WeeklyCategoryHeatmap` + lazy ECharts `HeatmapChart` with non-overriding hidden `VisualMapComponent`)**: Answers *"When did each kind of work happen?"* aligned to `reportingTimeZone` with selectable `60m` and `30m` bin sizes, dominant category color scaled by bin fill ratio (against each bin's exact elapsed `binDurationMs`, including doubled fall-back DST bins), contrast-safe `+` markers on mixed-category cells in both `60m` and `30m` modes, diagonal hatch `decal` on bins that miss coverage (including mixed Active + Unknown bins, see `hasMissingCoverage`), solid slate Idle cells matching `.idleSwatch`, rich tooltips (range, category breakdown, coverage), a full-category legend, an inline **Selected time bin** detail inspector with direct `Open in Day view` + `← Back to report` state restoration, and a keyboard-accessible time-bin table equivalent.
- **Shared ECharts runtime (`echartsTheme.ts`, `useManagedECharts.ts`, `ReportIntervalsTable.tsx`)**: All report charts read colors and font sizes from `src/client/styles/tokens.css`, honor `prefers-reduced-motion`, degrade cleanly when 2D canvas is unavailable, and share one interval drill-down table.

In focus, distractions, and context changes (#19), `FocusAnalysisSection` adds a transparent interruption and focus view below the category heatmap:

- **User-defined labels, thresholds, category roles, and worked counting examples**: An inline `Labels, thresholds & examples` panel exposes local-only exploration controls (preserving raw drafts while typing and normalizing cleanly on blur, without mutating saved edits or ActivityWatch evidence) for `passThroughMaxSeconds` (**Window flicker**, default `1s`, `0` turns it off), `briefSwitchMaxMinutes` (default `3m`), `idleBreakMinMinutes` (default `5m`), `focusRunMinMinutes` (default `20m`), `contextBasis` (`Category` default grouping uncategorized apps under `Unassigned` so raw app switches are never silently inferred as distractions, `Category + Project`, or opt-in `App / site`), user-defined focus score band names (`Fragmented`, `Mixed`, `Steady focus`), and per-category roles (`Neutral` default, `Focus` narrowing Deep focus runs, `Distraction` counting entries as distractions), paired with a worked counting examples table and explicit notices when filters or unassigned intervals are active.
- **Labeled Focus Heatmap (`EChartsFocusHeatmap`, sharing `echartsHeatmapShared.ts` and `partitionReportRangeIntoTimeBins`)**: Uses a dedicated blue-to-orange scale (`--ds-focus-scale-0` through `--ds-focus-scale-100`) with a centered labeled `50` midpoint, black or white markers chosen for 4.5:1 contrast against the cell, theme-aware selection and hover borders, diagonal hatch `decal` on bins that miss coverage (`hasMissingCoverage`), visits under the **Window flicker** threshold (default 1 s, the same `SUB_SECOND_FLICKER_MS` limit that collapses Day flicker groups) kept inside the run they interrupt, and synchronized `60m`/`30m` bin selection that clears stale selections across both heatmaps.
- **Daily Comparison Lines (`EChartsDailyFocusLines`)**: Plots non-negative straight lines (`smooth: false`, `connectNulls: false`) using distinct non-ramp sky-blue (`--ds-focus-line-context`, solid/circle) and warm magenta (`--ds-focus-line-distraction`, dashed/diamond) tokens so orange stays exclusively reserved for steady focus, plotting `0` on empty days and breaking the line (`null`) across missing observations or days without any scorable active context.
- **Interactive Traceable Summaries & Transitions Inspector**: Every KPI and summary pill cites displayed metrics directly and links straight to its day, interval, or transition table (`Transitions behind the counts`, capped at 8 rows with `Show all` expansion in each scope), with zero private titles/URLs/notes and `Open in Day view` + `← Back to report` full settings and scope restoration.

In category app and site treemap (#20), `CategoryTreemapSection` adds a full-width nested `"Which tools dominated each category?"` workspace built on `src/domain/reportHierarchy.ts` (`buildCategoryTreemap`):

- **Nested tiles & reconciliation**: Every leaf tile uses composite key `${categoryFilterValue}::${attributionKey}`, sized by exact attributed duration so the same app or website appearing in different categories displays cleanly under each parent without double counting, foreground sites credit their sanitized host (`via <Browser>`) without counting the browser twice, and manual entries without an app credit `Unattributed` while reconciling every parent total to the exact millisecond.
- **Stable colors & grouped tiny tiles**: Parent category headers (`upperLabel`) use `--ds-surface-slate` framed by each category's `--ds-color-*` token, leaf tiles use paired `--ds-fill-*` dark fills with `--ds-text-primary` (`>= 7:1` contrast) and truncated long names, and tiny tiles (`<2.5%` of scope or beyond top 6 per category, never collapsing a 1-item remainder) group into a quiet ink dashed-border `Other (N tools)` tile (keeping diagonal hatch exclusively reserved for Unknown coverage) that expands into a sorted interactive list (`treemap-other-list`).
- **Keyboard zoom, table parity & return restoration**: Keyboard-focusable category pills (`All categories` or any single category), a full nested semantic table (`treemap-accessible-table`) with wrapping long labels (`overflow-wrap: anywhere`), inline supporting intervals via `<ReportIntervalsTable />`, and `Open in Day view` + `← Back to report` snapshot restoration (`treemapCategoryFilter`, `treemapSelectedTileKey`).

In the Range → Category → Tool Sankey flow (#21), `ReportSankeySection` adds a full-width `"How did time divide across categories and tools?"` workspace built directly on `buildCategoryTreemap` (`buildReportSankeyFlow` + `computeSankeyHighlightSet` in `src/domain/reportHierarchy.ts`):

- **Flow conservation & treemap parity**: Uses prefixed internal node IDs (`range:root`, `cat:<filterValue>`, `tool:<attributionKey>`) so categories and apps sharing names never collide or form cycles; merges repeated apps/sites across categories into one right-column tool node with separate category links (zero double counting); keeps `Unattributed` manual entries visible; and groups dense named tool tails into an expandable `Other (N tools)` node while preserving exact Kirchhoff flow conservation and 100% treemap parity.
- **Legible path highlighting & dense-label readability**: Active-path ribbons render at `0.88` opacity in their category's `--ds-color-*` token while off-path ribbons dim gently to `0.25` and off-path nodes stay readable at `0.7` with `--ds-text-secondary` text (`Other` uses `--ds-edge-strong` with a dashed `--ds-text-primary` border); column 0/1 labels sit on translucent `--ds-bg-ink` badges bounded to column spacing so labels stay `>= 7:1` legible and non-overlapping even at `390px`; canvas height scales dynamically from `--ds-report-sankey-height` with `labelLayout.hideOverlap` for dense expanded flows.
- **Keyboard controls, semantic flow table & return restoration**: Keyboard path-highlight pills (`All flows`, categories, and tools), eager 2D-canvas fallback auto-revealing `sankey-accessible-table`, inline traced-path `<ReportIntervalsTable />` (zero private titles/URLs/notes), and `Open in Day view` + `← Back to report` restoring `sankeySelectedId` and `sankeyOtherExpanded`.

### Activity graph

[**Graph**](../images/report-graph.webp) ([phone](../images/report-graph-phone.webp)) answers "How do your tools connect?" for the same range, device, basis and filters as the rest of Reports.
Apps and sites are circles that grow with active time, so a node's area follows its duration.
The minimum size only applies after that scale, so it keeps short tools visible without inflating the others.
A line means at least one direct switch between two tools, and it gets thicker with more switches.
Idle, unknown, hidden or manual time between two captures breaks the link, using the same continuity rules as day ribbons and Focus.
A one-millisecond watcher seam keeps it, and a sub-second browser capture beside its own site drops out of the sequence.
A browser with nothing but those captures keeps its time in the tables but stays out of the graph and never counts as a tool used on its own.
The graph counts a switch that lands exactly on midnight once for the whole range, while day ribbons leave it out of both days.

- **Shapes and color.**
  Projects are squares and categories are diamonds, linked to their tools by dashed lines that grow with assigned time.
  They use their own, smaller size scale, so turning a layer on never resizes the tools.
  **Color tools by** reuses the category, project and tool colors from the rest of the app, and a tool takes the color with most of its time.
  The tooltip and inspector list the full mix, so a tool split across categories is never described by color alone.
  **Group** colors tools that switch mostly with each other, using a fixed order of the category palette.
- **Selection.**
  Select a tool, a line, a group or a table row to open the inspector and highlight its neighbors.
  The category and project rows in a tool's inspector select those nodes, so they are reachable without the canvas.
  The inspector shows the three largest of each and a **Show all** button for the rest.
  A project or category on a hidden layer asks you to turn the layer on before it offers a local graph.
  The local graph keeps the tools one, two or three steps away, and **Show whole graph** returns to the full view.
  Supporting intervals sit below the graph with **Edit** and **Open in Day view**, and **Back to report** restores the selection, local graph and limits.
- **Insights.**
  Each statement cites numbers from the tools and switches tables and selects what it describes.
  A quick visit is a run shorter than the Focus brief switch threshold between two runs of the same tool.
  Never call a switch a distraction, because a switch alone doesn't say why it happened.
- **Limits.**
  The graph starts with the 50 tools with most time and never draws more than 400.
  **Minimum switches per line** and **Only linked tools** thin a dense week, and a status line says how many tools, how much time and how many lines the limits hide.
  The tables, inspector and insights keep describing the whole range, and the selected tool, project or category stays in the graph.
- **Camera.**
  Drag to pan, use the zoom buttons or keyboard, and pinch or hold Ctrl or ⌘ with the scroll wheel to zoom.
  A plain scroll keeps moving the page so a long report never traps the pointer.
  The layout is deterministic, keeps its proportions and turns a fresh layout so it fills the frame.
  Changing a limit starts surviving nodes from their previous positions.
  Moving between a phone and a wider window lays the graph out again for the new shape, matching what that width opens with.

ECharts draws the graph and `d3-force` lays it out, both in a lazily loaded chunk.
ESLint allows `d3-` imports only in `src/client/reports/graph/activityGraphLayout.ts`.
Run `npm run test:e2e -- reports-graph` after building to check the keyboard path, scrolling, a stable layout and both themes at 1440, 1024 and 390 px.

In filtered report CSV export (#22), `ReportsWorkspace` pairs an **`Export CSV`** secondary action beside `Chart + table | Table only` backed by pure `src/domain/reportCsv.ts` (`serializeReportCsv`, `escapeCsvTextCell`):

- **Rectangular RFC 4180 UTF-8 export**: Emits UTF-8 BOM + CRLF lines with 21 columns carrying selected `basis`, `reporting_time_zone`, `range_start`, `range_end`, `coverage_state` (flagging truncation, `incompleteRanges`, or `webIncompleteRanges`), `device_id`, `filter_project`, `filter_category`, and only the filtered interval rows (or one explicit `empty` metadata row with `0` duration when empty) so `SUM(duration_ms)` reconciles exactly with `filteredActiveMs` (verified before download; `duration_minutes` is a 2-decimal display convenience).
- **Formula defense & privacy**: Every arbitrary text cell strips NUL bytes, neutralizes spreadsheet formula triggers (`=`, `+`, `-`, `@`, full-width equivalents, `\t`, `\r`, `\n`, including after ASCII/Unicode whitespace) with a leading `'`, and quotes `,`, `"`, `;`, `\t`, and multiline labels per RFC 4180 while omitting raw window titles, query/fragment URLs, and saved notes by construction.
- **Accessible feedback**: Works identically in Live and Demo modes directly from the displayed snapshot with deferred Blob URL revocation (`30s`) for Safari/Firefox compatibility, announcing exported row count, reconciled duration, filename, and partial-coverage state via a report-scoped `role="status"` notice (automatically clearing on filter/basis/range changes) or `role="alert"` on download failure.

**Agent approvals** (#24) opens the proposal and audit panel from the header.
Only Live shows a pending count.
Demo makes no API calls.

- **Preview & binding visibility**: Each pending card renders operation/domain pills, proposing token label and ID, base revision (`rN`), expiry timestamp in `reportingTimeZone`, truncated preview digest, a structured `Before → After` diff table, explicit overlap conflict callouts (`--ds-status-error`) when `trim-existing` / `replace-existing` applies, and a `Stale` badge disabling `Approve change` whenever `currentRevision` moves ahead of `baseRevision`.
- **Collapsed untrusted text & plain rendering**: Proposed entry notes and untrusted agent rationales remain absent from the DOM behind explicit `Show proposed note` and `Show agent rationale` disclosures (`aria-expanded`), rendered strictly as plain text without HTML injection.
- **Audit trail & atomic Undo**: Below pending proposals, the panel lists resolved proposal history (`approved`, `rejected`, `cancelled`, `expired`) and recent edit revisions attributed to `Daysplice UI` vs `MCP approved (<tokenLabel>)` with `Undone by rN` status and an inline `Undo latest edit` action that immediately refreshes Day, Week, Organization, and Reports views while leaving Observed and raw ActivityWatch unchanged.
- For rule revisions (#25), show the shared all-history warning (`RULES_APPLY_SCOPE_WARNING`) with an accent border.
  Show sampled, matched and changed spans, manual conflicts and before and after examples.
  Mark preserved overrides and keep rule patterns behind **Show proposed rules** as plain text.

## Dense timeline selection

Selection should move the highlight without changing Week row heights.
In forced colors, an inset border marks selection and the outer outline marks keyboard focus.
When a block spans several [rows in a busy week](../images/dense-selection.webp), keep its label below the date header until the block ends.
Keep all rows available for keyboard use and strip jumps, and show nonzero seconds in expanded source times so a 15-second capture does not read as zero length.

Run `npm run build` followed by `npm run test:e2e -- dense-selection` to compare two revisions on the same machine.
If the older revision predates `e2e/dense-selection.spec.ts`, copy that test into the older checkout before running it.
The test feeds an isolated fake ActivityWatch server 480 one-minute intervals on Monday and 80 six-minute intervals on each of the next six days.
It clicks ten times per view, including repeat selections, then opens the editor with the keyboard and checks both endpoints, focus and the active total.

The table shows local medians in milliseconds for the built client at 1440 × 900, comparing `b34180f` with this change.
The first number starts at pointer-down and includes gesture handling, while the second starts at click.
The first animation frame that sees the requested detail schedules the next frame as the endpoint.
This measures a paint opportunity, not pixels reaching the display.

| Browser | View | Before (press / click) | After (press / click) |
| --- | --- | ---: | ---: |
| Chromium | Day | 37 / 21 | 23 / 20 |
| Chromium | Week | 238 / 95 | 14 / 10 |
| WebKit | Day | 59 / 37 | 44 / 40 |
| WebKit | Week | 221 / 103 | 66 / 47 |

Frame timing varies with scheduling, so these samples show a clear Week improvement but do not establish a faster click phase in Day.
The CI check counts `Intl.DateTimeFormat.formatToParts` calls instead of using a timing threshold.
The maximum per interaction fell from 2,909 to 16 in Day and from 72,202 to 104 in Week.
A single selection must stay below 100 calls in Day and 300 in Week.
It does not measure initial loading or ActivityWatch response time.

## Extended time horizons

In the long-range rollup foundation (#64), the shared `Calendar range` navigation bar adds **Month** (`/month/YYYY-MM`), **Quarter** (`/quarter/YYYY-Qn`), **Year** (`/year/YYYY`), and **Custom** (`/custom/YYYY-MM-DD/YYYY-MM-DD`) beside **Day**, **Week**, and **Reports** (all supporting the `/demo` prefix and shared `device`, `basis`, `project`, and `category` query parameters).

- **Full-width analytical layout & masthead responsiveness**: Long-range horizon views share the sticky full-width layout (`data-layout="full-width"`) used by Reports, while Day and Week retain their desktop viewport-locked timeline scroll area (`data-layout="timeline"`). Below `1330px` navigation buttons drop icons and tighten padding; below `960px` and `760px` the navigation group wraps cleanly across full width so `1440px`, `1024px`, `961px`, `390px`, and `195px` viewports stay free of horizontal overflow.
- **Privacy-safe rollup summary & coverage honesty**: Long-range views query bounded daily/weekly/monthly rollups (`GET /api/v1/reports/rollup`, up to 366 calendar days) without transferring raw window titles, full URLs, notes, entry labels, or rule patterns. Totals reuse the five independent summary cards (**Total / Filtered active** with `Edited`/`Observed` pill, **Unassigned active**, **Unattributed active**, **Idle**, and diagonal-hatched **Unknown coverage**), pair categories with circular dots and projects with square swatches, surface explicit `Complete` / `Partial` / `Empty` / `No window watcher` coverage badges, and provide direct keyboard-accessible drill-down from any day, week, or month bucket into narrower views while preserving active filters.
- **Monthly view (`MonthHorizonView`, #65)**: Presents each 28–31-day calendar month as a Monday–Sunday interactive calendar grid (`role="grid"`) paired with a right-hand **Week total** subtotal rail on desktop (flowing cleanly underneath each week row via `grid-column: 1 / -1` below `760px` so phone and 200% zoom widths stay overflow-free). Every day cell prints its tabular day number, literal active duration (`—` when empty), optional exact DST hour indicator (`23h`, `23.5h`, `24.5h`, `25h`), diagonal hatching on `Partial`/`No window watcher`/`Unknown` coverage, and a proportional horizontal stacked category/project bar scaled to the month's peak day using stable `--ds-color-*` tokens. Full keyboard navigation (`ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`/`Home`/`End`/`PageUp`/`PageDown`, roving `tabIndex`, distinct `--ds-soft-accent` selection and outer `--ds-focus-ring`) updates an inline **Selected day details** inspector with direct **Open day in Day view** and **Open week in Week view** actions. Below the calendar, a synced **Daily breakdown trend** stacked column chart shares loading-persistent `Color by: Category | Project` and `Calendar + trend | Table only` toggles, exact round-hour Y-axis gridlines, diagonal-hatched caps for partial/unknown days, and accessible Daily and Weekly summary tables. Drilling down from a long-range horizon into Day or Week renders a `← Back to <Horizon>` return banner restoring the originating horizon, anchor date, filters, and basis alongside browser Back/Forward.
- **Quarterly view (`QuarterHorizonView`, #66)**: Summarizes 90–92-day quarters (`YYYY-Q1`–`YYYY-Q4`, including 91-day leap-year Q1 and DST quarters) in three macro layers backed by `src/domain/quarterView.ts` and shared `HorizonRollupShared` primitives: (1) **3-month comparison** cards with month totals, share of quarter, honest month-over-month deltas (`null` percentage on zero baselines), proportional stacked strips, top-3 mix, coverage gap badges, and direct **Open month** actions; (2) an interactive **Weekly momentum** stacked column chart (~13–14 clipped ISO weeks) with round-hour gridlines, `ArrowLeft`/`ArrowRight`/`Home`/`End` roving keyboard navigation, diagonal-hatched coverage gap caps, and an inline **Selected week details** inspector with **Open week in Week view**, **Open month**, and **Open start day** drill-downs; and (3) a **3-month allocation shift** table comparing each category or project's duration and share across all three months with traceable `M1 → M3` percentage-point shifts, followed by accessible Weekly/Monthly/Daily summary tables and shared Categories/Projects/Apps & sites breakdowns.
- **Yearly view (`YearHorizonView`, #67)**: Presents a 365- or 366-day calendar year (`YYYY`) in one macro scan backed by `src/domain/yearView.ts` and the shared `HorizonStackedBarChart` / `HorizonPeriodTableSection` primitives: (1) **Quarterly pace** (`Q1`–`Q4` cards with honest quarter-over-quarter deltas, stacked strips, coverage gap badges, and direct **Open quarter** actions); (2) a **12-month trend** stacked column chart (`Jan`–`Dec`) with loading-persistent `Color by: Category | Project` and `Charts + table | Table only` toggles plus an inline **Selected month details** inspector (**Open month in Month view**, **Open quarter**, **Open first week**); and (3) an **annual activity density heatmap** (52–54 columns, one per Monday–Sunday calendar week intersecting the year including partial boundary weeks) inside an overflow-safe scroll container with a 4-step intensity scale, distinct diagonal hatching for partial/unknown/missing-watcher days, roving keyboard navigation (`ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`/`Home`/`End`), and an inline **Selected heatmap day** strip linking directly to Day, Week, and Month views alongside accessible Monthly/Weekly/Daily tables and shared breakdowns.
- **Custom date range view (`CustomHorizonView`, #68)**: Adapts chart and summary granularity automatically to any valid `1..366`-day slice (`/custom/YYYY-MM-DD/YYYY-MM-DD`) backed by `src/domain/customView.ts`: **Short (`1..35` days, including single-day spans)** defaults to **Daily** stacked bars (`dense` above 16 days); **Medium (`36..120` days)** defaults to **Weekly** clipped ISO-week stacked bars paired with an **Intersecting calendar months** card strip; and **Long (`121..366` days)** defaults to **Monthly** clipped calendar-month stacked bars (minimum 2h whole-hour axis floor) paired with the monthly overview strip. Persistent controls mounted above loading/error boundaries provide `Custom start date` / `Custom end date` pickers, 6 reporting-timezone presets (`Last 7 days`, `Last 14 days`, `Last 30 days`, `Last 90 days`, `Previous month`, `Year to date`), inline validation with a 1-click **Swap dates** action when `end < start`, an explicit `Auto` vs `Manual` granularity badge and override switch (using horizontal scroll inside the chart plot area for dense `> 45`-bar overrides so the page stays overflow-free), loading-persistent `Color by` and display toggles, privacy-safe formula-guarded **Export CSV**, and 1-click **Open in Reports** for spans within Reports' `<= 336`-hour DST-aware bound (with an inline explanation on 337-hour fall-back DST 14-day spans), alongside keyboard-navigable bucket inspection, Day/Week/Month/Quarter drill-down with custom-range return banners, accessible Daily/Weekly/Monthly tables, and shared breakdowns.

