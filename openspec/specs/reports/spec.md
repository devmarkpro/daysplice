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

### Requirement: Transparent user-defined focus labels, thresholds, and counting examples
The Reports workspace SHALL specify and expose local-only user-editable focus score band labels, category role labels (`focus`, `neutral`, `distraction`), transition thresholds (`briefSwitchMaxMinutes`, `idleBreakMinMinutes`, `focusRunMinMinutes`, `contextBasis`), and worked counting examples that explicitly separate sustained context changes from distractions without inferring distraction from same-context or uncategorized app switches or implying good/bad work through category colors.

#### Scenario: Customizing local focus labels, distraction categories, and thresholds updates counts transparently and reversibly
- **WHEN** a person edits focus band labels (including multi-word labels with spaces), thresholds (including multi-digit values), context grouping (`Category`, `Category + Project`, or opt-in `App / site`), or category roles in `Reports`, or activates `Reset defaults`
- **THEN** settings remain strictly local to the current exploration session without mutating saved edits, ActivityWatch evidence, or Timeline Undo history; raw input drafts remain intact while typing and out-of-range or blank values normalize safely on blur; private titles/URLs/notes stay omitted; same-context and default uncategorized app switches produce zero transitions; brief switches and user-labeled distraction entries count as distractions rather than sustained context changes; brief or sustained returns to the anchor context are not double-counted; and idle breaks and Unknown spans reset continuity without counting transitions, except for a one-millisecond watcher seam outside incomplete coverage

### Requirement: Labeled focus heatmap, daily comparison lines, traceable summaries, and transition inspection
The Reports workspace SHALL pair an aligned day-by-time focus heatmap on a separate blue-to-orange scale with a centered labeled midpoint against daily straight-line comparison charts for context changes and distractions, interactive traceable summaries grounded strictly in displayed values, keyboard-accessible table equivalents, explicit Unknown coverage and active-filter visibility, and inspection of the exact transitions and supporting intervals behind every count.

#### Scenario: Inspecting focus heatmap bins, Unknown coverage, and daily comparison lines without bridging missing observations
- **WHEN** a person views the Focus & interruptions section for a range containing steady focus runs, brief switches, sustained context changes, idle gaps, empty days, and Unknown coverage
- **THEN** the focus heatmap aligns to the same local days, timezone, and synchronized `60m`/`30m` bin size as the category heatmap using a blue-to-orange scale with centered midpoint `50` and diagonal hatch on Unknown bins, the daily comparison chart draws non-negative straight lines (`connectNulls: false`) in distinct non-ramp colors plotting `0` on empty days and leaving gaps across missing-observation days, and traceable summaries cite only displayed metrics with direct inspect actions

#### Scenario: Inspecting counted transitions behind a cell or day and opening supporting intervals in Day view
- **WHEN** a person selects a focus heatmap bin, a day on the daily comparison chart, or a row in the accessible focus/daily table, inspects the counted transitions behind the numbers, activates `Open in Day view`, and later activates `← Back to report`
- **THEN** the transitions inspector lists every counted context change and distraction with exact timestamp, reason, and from→to contexts without leaking raw window titles, URLs, or notes, opens the supporting interval in Day view, and restores the local focus settings, bin size, and selected day or bin on return

### Requirement: Category app and site treemap with tiny-tile grouping, total reconciliation, and table parity
The Reports workspace SHALL render a full-width nested category-to-tool treemap sized by attributed duration using stable category color tokens, grouping tiny tiles into an expandable sorted list, handling repeated tools across categories and unattributed manual entries while reconciling all parent totals, and providing keyboard drill-down and semantic table parity.

#### Scenario: Sizing nested category tiles, reconciling repeated apps and unattributed manual entries, and expanding grouped tiny tiles
- **WHEN** a person views the category treemap for a range containing categorized sites, the same app assigned to multiple categories, manual entries without an app (`Unattributed`), and multiple tiny tools below the grouping threshold
- **THEN** each category parent displays its stable color, label, and reconciled total equal to the sum of its nested tiles, repeated apps appear separately under each category with distinct totals that reconcile globally without double counting, manual entries appear under `Unattributed`, and activating an `Other (N tools)` tile or table button expands the grouped tiny tiles into a sorted interactive list conserving the parent total

#### Scenario: Keyboard category drill-down, long tool names, narrow layouts, and Day view return restoration
- **WHEN** a person drills into a category or tool via keyboard controls or the accessible nested treemap table (including with long domain/app names, narrow 390px viewports, empty ranges, or unavailable 2D canvas), opens a supporting interval in Day view, and activates `← Back to report`
- **THEN** long names truncate cleanly on tiles and wrap without horizontal page overflow in tables/lists, empty ranges show an explicit empty state and unavailable canvas falls back cleanly to the nested accessible table, supporting intervals match the exact `(category, tool)` slice without exposing private titles/URLs/notes, and returning restores the treemap category zoom and selected tile

### Requirement: Interactive range-to-category-to-tool Sankey flow with path highlighting and treemap parity
The Reports workspace SHALL render a full-width interactive Sankey diagram tracing filtered active time from the selected range through categories to apps, foreground websites, unattributed manual entries, and expandable grouped flows, conserving all totals without double counting, reconciling with the category treemap, highlighting any selected path while keeping other flows legible, and providing drill-down and a semantic flow table.

#### Scenario: Tracing range → category → tool flows with unattributed, repeated-app, and grouped flows reconciling to the treemap
- **WHEN** a person chooses `Time flow` or `All sections` in `Reports` with categorized websites, the same app used across multiple categories, manual entries without an app (`Unattributed`), and dense small tools
- **THEN** the Sankey diagram displays `range → category → tool` flows using each category's stable color token with exact durations and shares, repeated apps merge into one tool node with distinct category links without double counting, `Unattributed` and expandable `Other (N tools)` flows stay visible, and every category and tool total reconciles exactly with the Category Treemap

#### Scenario: Highlighting a single path legibly, inspecting supporting intervals, handling dense labels/empty states, and restoring state from Day view
- **WHEN** a person highlights a category, tool, or category→tool flow via the Sankey canvas, keyboard path controls, or accessible semantic flow table (including dense labels, narrow 390px layouts, empty ranges, or unavailable 2D canvas), opens a supporting interval in Day view, and activates `← Back to report`
- **THEN** the selected path highlights cleanly while surrounding flows stay legible, supporting intervals match the exact traced path without leaking private titles/URLs/notes, empty ranges show an explicit empty state and unavailable canvas auto-reveals the semantic flow table, narrow layouts stay free of page horizontal overflow, and returning restores the selected flow path and Other expansion state

### Requirement: Privacy-safe, formula-guarded CSV export of the filtered report
The Reports workspace SHALL export the currently filtered report as an RFC 4180 UTF-8 CSV including selected basis, reporting timezone, range, coverage state, and active filters, exporting only filtered rows whose durations reconcile exactly with the report, guarding arbitrary text against spreadsheet formula interpretation, and omitting private window titles, full URLs, and saved entry notes by default.

#### Scenario: Exporting filtered rows with exact duration reconciliation, formula guards, and privacy
- **WHEN** a person activates `Export CSV` on a filtered report containing categorized apps, foreground websites, manual entries with notes, formula-like labels (`=`, `+`, `-`, `@`, leading whitespace/tab), Unicode text, commas, double quotes, and multiline labels
- **THEN** the downloaded UTF-8 CSV includes the selected basis, reporting timezone, range, and active filters, exports only the filtered intervals whose `duration_ms` column sums to exact `filteredActiveMs`, prefixes dangerous formula triggers with `'`, escapes commas/quotes/newlines per RFC 4180, preserves Unicode accurately, and omits private window titles, query/fragment URLs, and saved entry notes

#### Scenario: Exporting an empty filtered report preserves metadata and zero duration
- **WHEN** a person activates `Export CSV` when zero intervals match the active report range or filters
- **THEN** the downloaded CSV remains valid RFC 4180 with the header row and an explicit `empty` metadata row containing the selected basis, reporting timezone, range, active filters, and `0` duration while showing accessible status feedback

### Requirement: Explore sequence, focus rhythm and period change
Reports SHALL show ordered day ribbons, a focus rhythm summary and an optional previous-period comparison using the selected basis, device, time zone and filters, with keyboard-accessible tables and interval details.

#### Scenario: Inspect the sequence within an hour
- **WHEN** a person changes the ribbon color key and inspects a local day
- **THEN** individual active intervals retain their positions, idle and unknown remain distinct, and the person can open the matching interval in Day

#### Scenario: Read the focus rhythm
- **WHEN** a person examines the same clock bin across days
- **THEN** only scored bins contribute to the median, quartiles and sample count, gaps remain disconnected and the selected day can be compared to those samples

#### Scenario: Compare like periods
- **WHEN** a person requests a comparison
- **THEN** the previous equal number of local calendar days uses a separate bounded read and shows changes in recorded time without inventing a percentage from a zero baseline

#### Scenario: No comparable history
- **WHEN** the previous range is missing, fails to load or exceeds the read limit
- **THEN** the current report remains usable and the comparison explains why it is unavailable

### Requirement: Explain incomplete context in busy reports
Reports SHALL distinguish an attribution boundary from a tool switch and avoid presenting wholly unclassified time as rated category focus.

#### Scenario: Unclassified activity and browser fallback
- **WHEN** all activity lacks categories and a site alternates with its browser fallback
- **THEN** the ribbons initially show tools, category focus has no score and the fallback itself does not count as a switch or distraction

#### Scenario: Inspect a long interval list
- **WHEN** a report contains hundreds of supporting intervals
- **THEN** a bounded list exposes the exact rows and their actions through keyboard-accessible navigation
- **AND** each selection keeps its own page across edits and a return from Day

#### Scenario: Distinguish a watcher seam from missing coverage
- **WHEN** two scored captures are separated by a one-millisecond Unknown span outside incomplete coverage
- **THEN** focus and ribbon switches treat the captures as adjacent but the gap remains Unknown and contributes no active or scored time
- **AND** a longer Unknown span or an incomplete read breaks continuity

### Requirement: Explore one report question at a time
Reports SHALL initially show day ribbons without mounting unrelated visualizations, support all existing section fragments and allow deliberate comparison of all sections.

#### Scenario: Choose a question or compare sections
- **WHEN** a person opens Reports and chooses Focus or All sections
- **THEN** the default contains only time insights, Focus replaces it with focus analysis, and All sections makes the full set of charts and tables available together

#### Scenario: Resume a specific question
- **WHEN** a person opens a section fragment, changes a filter and reloads
- **THEN** the selected section and filters survive without changing the active time calculation or losing keyboard access to its table

### Requirement: Preserve hidden time during inspection
Edited reports SHALL support inspection of hidden coverage without including private content or counting hidden time as active.

#### Scenario: Inspect a hidden fragment
- **WHEN** a manual entry splits a hidden interval and the person inspects the later fragment
- **THEN** Day selects only that fragment and Reports shows its bounds as hidden with the correct total

#### Scenario: Read hidden coverage safely
- **WHEN** a dashboard client requests hidden coverage
- **THEN** each returned slice contains only its date, start, end and duration and the slices reconcile with the daily hidden totals
- **AND** a client that does not request it receives the existing response shape

### Requirement: Pass-through visits in focus analysis
Focus analysis SHALL treat a group of linked visits that are each, and together, shorter than the pass-through threshold as part of the run they interrupt, including visits to apps that aren't scored.
Such a group SHALL NOT count as a distraction or a context change and SHALL NOT end the run.
A visit to a category tagged as Distraction SHALL still count whatever its length.

#### Scenario: Flicker between two apps
- **GIVEN** 10 minutes in one app, half a second in a second app and 10 minutes in a third app, all linked
- **WHEN** a person views Focus with the default threshold
- **THEN** one context change is counted and no distraction

#### Scenario: Flicker back into the same app
- **GIVEN** 12 minutes in one app, half a second in another and 12 more minutes in the first, all linked
- **WHEN** a person views Focus with a deep focus threshold of 20 minutes
- **THEN** the first app forms one 24-minute deep focus run

#### Scenario: Flicker through an unassigned app
- **GIVEN** 12 minutes in a Development app, half a second in an unassigned app and 12 more minutes in the Development app, all linked
- **WHEN** a person views Focus grouped by category with a deep focus threshold of 20 minutes
- **THEN** one 24-minute deep focus run is counted, and the unassigned half second isn't scored

#### Scenario: A long chain of short visits
- **GIVEN** four linked visits of 600 ms each to two other apps between two runs of one app
- **WHEN** a person views Focus with the default threshold
- **THEN** the visits count as brief visits, because together they last longer than the threshold

### Requirement: Window flicker threshold
The pass-through threshold SHALL default to one second, accept 0 to 10 seconds, turn off at 0, and appear with the other focus thresholds under **Labels, thresholds & examples**.

#### Scenario: Threshold turned off
- **WHEN** a person sets the pass-through threshold to 0
- **THEN** every visit counts as it did before this change, and the settings summary says flicker is counted

### Requirement: Hatch only missing coverage
The focus and category heatmaps SHALL hatch a cell only when it holds at least one second of Unknown time other than one-millisecond watcher seams, and the daily focus summary SHALL use the same rule for a partial day.
Cell status, tooltips, tables and totals SHALL still show the exact Unknown time.

#### Scenario: A busy hour with watcher seams
- **GIVEN** an hour of active time with a dozen one-millisecond watcher seams and no other Unknown time
- **WHEN** a person views the focus heatmap
- **THEN** the cell shows its score colour without the hatch

#### Scenario: A real gap
- **GIVEN** an hour with a gap of one second or more in watcher coverage
- **WHEN** a person views the focus heatmap
- **THEN** the cell is hatched, and its tooltip shows the exact Unknown time

### Requirement: Organize unassigned time
Reports SHALL offer an Organize question that shows how much Edited active time in the range has a project and a category, with the same filters and totals as Reports.
It SHALL group the unassigned time a rule can still change by website, app and repeated window title word, ranked by duration, without counting a capture twice in one group.
Each group SHALL show its duration, the rule it would become and sample captures, and titles SHALL stay in the browser.

#### Scenario: See coverage and groups
- **GIVEN** a week where most active time has no project or category
- **WHEN** the person chooses **Organize unassigned time** from the Unassigned total
- **THEN** Organize shows the organized share with the same unassigned total as Reports, and lists groups such as a title word with its duration, rule and samples

#### Scenario: Leave explicit choices alone
- **GIVEN** time with a manually cleared category, private browsing or a saved entry
- **WHEN** Organize groups the unassigned time
- **THEN** that time counts as needing a manual choice and no group includes it

#### Scenario: Prepare a rule from a group
- **GIVEN** a group for a repeated title word
- **WHEN** the person chooses an existing or new project and presses **Review rule**
- **THEN** the rule builder opens with that rule added and the report range as the dry-run range, and nothing changes until the person applies it

#### Scenario: Undo a rule applied from Organize
- **GIVEN** the person applied a rule prepared in Organize
- **WHEN** Organize returns
- **THEN** it names the rule with **Undo**, the coverage reflects the rule, and Undo restores the previous coverage

### Requirement: Name Organize groups with AI
Organize SHALL offer AI names for its top groups, show each suggestion with its rationale on the group it names and offer **Create and review rule** and **Dismiss**.
Accepting SHALL open the rule builder with the group's rule and the new item, so the dry run still comes before any assignment.
Organize SHALL explain when no provider is enabled or title word groups were left out, and the demo SHALL show synthetic suggestions without a provider.

#### Scenario: Accept a name and review its rule
- **GIVEN** a suggested category for an app group in Organize
- **WHEN** the person accepts it
- **THEN** the rule builder opens with that app's rule assigning the new category and the report range as the dry run

#### Scenario: No provider
- **GIVEN** no AI provider is enabled in live mode
- **WHEN** the person opens Organize
- **THEN** the AI panel says to enable a provider in Settings and sends nothing

#### Scenario: Title word groups left out
- **GIVEN** Organize lists title word groups and the Data settings don't share cleaned window titles
- **WHEN** the person previews the request
- **THEN** the panel says title word groups weren't sent and where to share cleaned titles
