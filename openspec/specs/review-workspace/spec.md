# review-workspace Specification

## Purpose

Help a person find and correct an interval without losing their place, using a layout and color scheme that work on their screen.

## Requirements

### Requirement: Navigate and edit the visible timeline
Daysplice SHALL use the available desktop workspace for Day and Week and preserve the position of the underlying timeline while editing.

#### Scenario: Wide display and narrow display
- **WHEN** a person views Day or Week on a wide desktop and then a phone
- **THEN** the timeline grows with the desktop width and height and the phone has no page-level horizontal overflow or nested Day scroller

#### Scenario: Find and correct an interval
- **WHEN** a person navigates from the day overview to an interval and opens its edit action
- **THEN** the row has a visible landing marker and the editor shows the interval without shifting the timeline or revealing private details automatically and cancellation returns focus to the trigger

#### Scenario: Escape while saving a draft
- **WHEN** an entry, catalog item or rule update is still saving and the person presses Escape repeatedly
- **THEN** the editor stays open, a failed request leaves the draft and error visible, and Escape works again once the request settles

#### Scenario: Keep or discard entry changes
- **WHEN** a person opens a blank entry, types a label and presses Escape or Cancel
- **THEN** the blank label initially explains why Save is disabled and the changed draft stays open unless the person confirms discarding it

#### Scenario: Change the color key
- **WHEN** a person switches from tool to category colors and changes from Day to Week
- **THEN** the strip, Day rows and Week blocks use the same selected color key

#### Scenario: Explore sample data
- **WHEN** a person opens Demo from the unavailable service screen and reloads
- **THEN** the demo stays labeled until they exit it and the regular header has no data source switch

### Requirement: Navigate report sections
Daysplice SHALL let a person jump between report sections without losing the selected filters or their place as charts load.

#### Scenario: Jump between sections and change a filter
- **WHEN** a person follows the links for distribution, weekly pattern, focus, tools, time flow and breakdown, then changes a category filter
- **THEN** each link reaches its section, loading the charts keeps the selected section in view, and Back, Forward and reload keep the report filters consistent with the URL

### Requirement: Choose a local appearance
Daysplice SHALL offer system, light and dark modes, presets and a customizable accent with readable contrast.

#### Scenario: Customize and reset
- **WHEN** a person chooses a mode and custom color and reloads the browser
- **THEN** the saved surface applies before the client bundle runs and the appearance persists across review views until the person changes it or restores the system defaults

#### Scenario: Read heatmap markers across themes
- **WHEN** a heatmap cell contains a transition count or mixed-category marker and the person switches between light and dark themes
- **THEN** the marker has at least 4.5:1 contrast against the cell in both themes

### Requirement: Navigate workspace visits by path
Daysplice SHALL give Day, Week, Month, Quarter, Year, Custom, and Reports stable canonical paths, preserve selected device, reporting timezone, Observed/Edited basis, project, and category filters across horizon switches and drill-downs, and restore prior workspace visits on browser Back and Forward.

#### Scenario: Restore a visit
- **WHEN** a person switches across Day, Week, Month, Quarter, Year, Custom, and Reports and navigates Back or Forward
- **THEN** each visit restores the view, horizon period or custom dates, source, device, basis, and filters without extra history entries or clearing demo edits

#### Scenario: Open a legacy link
- **WHEN** a person visits a query-based view link or reloads a canonical path (`/day/...`, `/week/...`, `/month/YYYY-MM`, `/quarter/YYYY-Qn`, `/year/YYYY`, `/custom/YYYY-MM-DD/YYYY-MM-DD`, `/reports/...`, with or without `/demo`)
- **THEN** the same view and range open, the demo prefix stays isolated, and filter or basis changes replace the current visit

#### Scenario: Protect an open editor
- **WHEN** a person presses Back within the workspace while editing an unsaved entry
- **THEN** the draft remains available and the URL still matches the displayed workspace

#### Scenario: Switch horizons and drill down with shared filters across desktop and mobile widths
- **WHEN** a person selects a device, basis, project, or category filter, switches between Day, Week, Month, Quarter, Year, and Custom, and drills down from a month, week, or day rollup bucket into a narrower view at 1440px, 1024px, 961px, 390px, and 195px widths
- **THEN** the selected device, reporting timezone, basis, and filters remain intact across every transition, Back restores the broader horizon visit cleanly, and every viewport keeps zero horizontal page overflow

### Requirement: Edit an interval where it appears
The Edited workspace SHALL offer the same entry editor from Week and supporting report intervals, preserving context without switching to Day.

#### Scenario: Correct a captured interval
- **WHEN** a person edits an active interval from a report or the Week inspector
- **THEN** saving updates Edited in place, retains the view and filters, and leaves Observed unchanged

#### Scenario: Edit a saved interval across midnight
- **WHEN** a person opens a saved interval from a daily report slice
- **THEN** the editor uses the complete saved entry with its private note hidden and preserves unchanged fields on save

#### Scenario: Stale or unavailable detail
- **WHEN** the day is unavailable or no longer matches the report
- **THEN** editing cannot target a different interval and the person can retry or return without losing the report

### Requirement: Select intervals on a dense timeline
The workspace SHALL reuse unchanged interval time labels during local selection without dropping intervals or changing their boundaries.

#### Scenario: Expand and collapse a busy day
- **WHEN** a person repeatedly expands and collapses different intervals on an already loaded day
- **THEN** each chosen row reflects the action, the other intervals remain available and the browser does not reformat the whole day on each click

#### Scenario: Inspect a busy week
- **WHEN** a person selects different blocks on an already loaded week
- **THEN** the inspector follows the chosen block, its original bounds remain editable and the browser does not reformat the whole week on each click

### Requirement: Review busy timelines at two scales
The workspace SHALL offer grouped and exact views of the same resolved basis without changing or rounding the underlying evidence.

#### Scenario: Review a fragmented day
- **WHEN** a person opens a busy day with active captures separated by one-millisecond watcher gaps
- **THEN** the default feed groups work, accounts separately for unknown time and lets the person reach the original interval without exposing private evidence by default

#### Scenario: Inspect a busy week by clock time
- **WHEN** the week has many short captures
- **THEN** the overview is bounded by clock slots rather than event count and the user can inspect and edit individual members without leaving Week

#### Scenario: Assign without replacing activity
- **WHEN** a person changes only the project or category on a captured interval in the editor
- **THEN** the assignment applies to Edited without replacing tool attribution, and Observed remains unchanged

### Requirement: Review a busy day on a phone
The workspace SHALL show the selected active total before Day activity, keep the full breakdown reachable and provide secondary controls without permanently displacing the timeline on phones.

#### Scenario: Read a fragmented day
- **WHEN** a person opens a fragmented day at 390 by 844 CSS pixels with default settings and no alerts
- **THEN** the first session starts within the first 320 CSS pixels, the page scrolls without a nested Day scroller and the total leads to the selected breakdown

#### Scenario: Change context from a phone
- **WHEN** a person changes basis, filters the day and opens a longer range from the phone controls
- **THEN** the total follows the selected basis, active filters stay apparent and the destination preserves the filters and basis

#### Scenario: Recognize selected options across views
- **WHEN** a person uses a keyboard to switch options in Day, Reports and a longer range with a saved accent
- **THEN** the selected option uses the same accent treatment in each view and keyboard focus is independently visible

### Requirement: Keep tools separate from the review timeline
The workspace SHALL distinguish time ranges from tasks, preserve the current review when managing a catalog or rules and protect unsaved changes when dismissing those tools.

#### Scenario: Return from Reports to the last review range
- **WHEN** a person chooses a desktop range, opens Reports and chooses Review
- **THEN** the previous range opens with its selected filters and basis intact

#### Scenario: Cancel a tool with a draft
- **WHEN** a person tries to dismiss a changed rule or catalog draft
- **THEN** keeping the draft preserves the inputs and discarding it returns to the unchanged timeline without applying the draft

#### Scenario: Try another rule preview date
- **WHEN** a person runs a preview on another day or chooses custom dates in Rules
- **THEN** the dates are visible, the result identifies the sampled range and the underlying workspace date stays unchanged

#### Scenario: Check an approval across views
- **WHEN** a person opens approvals and changes the range
- **THEN** the approval controls stay available in a bounded region and the person can inspect the updated timeline

### Requirement: Prioritize the primary visualization on narrow screens
The workspace SHALL keep active time visible and place the primary calendar, trend or report question before secondary metrics on phones.

#### Scenario: Check a range on a phone
- **WHEN** a person opens Reports, Month, Quarter, Year or Custom at phone width
- **THEN** the primary view comes before the unassigned metric, and the full coverage breakdown remains available without horizontal page overflow

### Requirement: Inspect a local time in context
The workspace SHALL support non-mutating precise time and range inspection in Day, Week and Reports, using the current reporting zone, basis and filters.

#### Scenario: Locate an exact interval
- **WHEN** a person enters a time, selects a position on the ruler or moves through the agenda by keyboard
- **THEN** the ruler and selected evidence agree, opening the result selects the original interval, and private details stay collapsed

#### Scenario: Check a range and zoom
- **WHEN** a person chooses a start and end or zooms to an hour or fifteen minutes
- **THEN** the summary clips matching active, idle and unknown time to that half-open range without changing the original intervals or inventing coverage

#### Scenario: Inspect the phone week
- **WHEN** a person opens the Week agenda on a phone
- **THEN** the bottom sheet shows all seven dates and the selected day's activity, Escape restores focus without moving the grid, and a chosen interval can be revealed in Week

#### Scenario: Follow a report selection
- **WHEN** a person opens a matching report interval from the agenda
- **THEN** Day shows the selection in the same basis and returning restores the report question and filters

#### Scenario: Handle clock changes
- **WHEN** a person enters a skipped or repeated local time
- **THEN** a skipped time has an explanation and a repeated time requires an explicit occurrence before selection

### Requirement: Browse short captures without an unbounded list
Day Sessions and Week Overview SHALL keep quick switches collapsed until requested and page the underlying evidence without changing the recorded time or the scope of a batch action.

#### Scenario: Review a burst on a phone
- **WHEN** a person opens a session with 480 consecutive quarter-second captures
- **THEN** the summary shows the count, tools, time bounds and active duration, and expansion shows at most eight individual switches with exact times and millisecond durations

#### Scenario: Reach a particular capture
- **WHEN** the person uses a page number or keyboard navigation to reach a later page in a burst or an ordinary long session
- **THEN** the range and count follow the page, the original capture remains available for inspection and only Edited offers editing

#### Scenario: Keep the original evidence and selection
- **WHEN** the person changes pages or closes the disclosure in Day or Week
- **THEN** totals and the batch scope remain unchanged, private titles stay hidden and all captures are still reachable

### Requirement: Review optional attention items
Day and Week SHALL provide a read-only review queue over the current device, range and basis without applying a rule, accepting a proposal or changing any activity.

#### Scenario: Review overlapping reasons
- **WHEN** an interval lacks both a project and a category, or the same tool has repeated explicit assignments
- **THEN** each matching reason links to its supporting intervals, the interface explains overlap and no combined duration is shown

#### Scenario: Review gaps without losing context
- **WHEN** the person checks gaps in the selected Day or Week and closes the queue
- **THEN** confirmed idle, unknown coverage and one-millisecond seams remain distinct and the date, basis, device and filters are unchanged

#### Scenario: Distinguish isolated watcher gaps
- **WHEN** midnight splits a longer unknown gap into one-millisecond pieces or a read is incomplete for that time
- **THEN** those pieces remain unknown coverage and only isolated one-millisecond gaps outside incomplete reads appear as watcher seams

#### Scenario: Follow an item safely
- **WHEN** a person follows an interval, session or pending proposal from the queue
- **THEN** the existing timeline, session controls or approvals preview opens without a mutation and private details stay collapsed

### Requirement: Label the Day strip at clock times
The Day strip SHALL label at most eight positions at clean local clock times, such as whole hours on a full day, with each label at its true position.
Its jump targets SHALL still cover the whole strip.

#### Scenario: A long day
- **GIVEN** activity from 00:00 to 17:21 local time
- **WHEN** a person opens Day
- **THEN** the strip reads 00:00, 03:00, 06:00, 09:00, 12:00 and 15:00, and a capture at 02:32 sits 152 minutes into the strip

#### Scenario: Offsets and daylight saving
- **WHEN** a day starts at 09:47 in a zone with a half-hour offset, or crosses a spring-forward, fall-back or 30-minute change
- **THEN** the labels still read whole clock times at their true positions, and a repeated hour shows which occurrence it is

### Requirement: One disclosure control
Every expandable section SHALL use one disclosure control with a chevron that turns when open, a visible focus ring and a touch-size target, and the control SHALL appear in the development controls gallery.

#### Scenario: Open and close a disclosure
- **WHEN** a person opens **Narrative review** or **Suggest assignments and rules** with a pointer or the keyboard
- **THEN** the chevron turns to show it is open, focus stays visible, and the browser's own triangle is not shown

### Requirement: Start rule previews on a useful day
Opening Rules SHALL start the preview on the reviewed day when it has activity, and otherwise on the latest day with activity in the loaded range.

#### Scenario: A week that starts on an empty day
- **GIVEN** Reports for a week whose Monday has no activity and whose Friday is the latest day with activity
- **WHEN** a person opens Rules
- **THEN** the preview date is that Friday, and changing it still previews any date

### Requirement: Center icons in buttons
A button that shows an icon beside its label SHALL center the icon vertically on the label and keep a visible gap between them.

#### Scenario: Daily brief button
- **WHEN** a person opens Day with the **Daily brief & standup** button visible
- **THEN** its icon is centered on the label within one pixel and separated from it by at least 6 px

### Requirement: Fold gaps between Day sessions
Day sessions SHALL show Idle and Unknown time between sessions as a slim separator with its kind and duration instead of a session row, with one separator for adjacent gaps.
A break of an hour or more SHALL show its start and end times on a taller separator.
A gap in which neither Idle nor Unknown time reaches a second SHALL NOT get a separator, whatever the Intervals fold setting.
The separators SHALL NOT change totals, **Find time** or the review queue.

#### Scenario: A short break
- **GIVEN** a session ending at 10:00, 13 minutes of Idle time and a session starting at 10:13
- **WHEN** a person opens Day sessions
- **THEN** one slim separator reads "Idle 13m" between the two sessions, and the work session count and active total don't change

#### Scenario: Adjacent gaps
- **GIVEN** 12 minutes of Idle time, 19 seconds of Unknown time and 3 more minutes of Idle time between two sessions
- **WHEN** a person opens Day sessions
- **THEN** one separator reads "Idle 15m · Unknown 19s"

#### Scenario: A sub-second Unknown gap
- **GIVEN** 400 milliseconds of Unknown time between two sessions
- **WHEN** a person opens Day sessions
- **THEN** no separator appears between them, the Unknown total still includes the 400 milliseconds, and neither session lists "<1s unknown"

#### Scenario: The night before the first session
- **GIVEN** Idle time from 00:00 to 04:12 before the first session
- **WHEN** a person opens Day sessions
- **THEN** a taller separator reads "Idle 4h 12m" with 00:00 and 04:12 in its time column

### Requirement: Reach and open a gap separator
Each gap separator SHALL be a button that keyboard and screen reader users can reach, with an accessible name that holds its kind, duration and clock times.
Opening it SHALL list its intervals with **Inspect**, and a Day strip jump into the gap SHALL land on it.
Its target SHALL be at least 24 px tall with a pointer and 44 px on touch.

#### Scenario: Keyboard and screen reader
- **WHEN** a person tabs to the separator for Idle time from 04:21 to 04:35 and presses Enter
- **THEN** its name is "Idle 14m, 04:21 to 04:35", it reports that it is expanded, and the Idle interval appears with **Inspect**

#### Scenario: Jump into a break
- **WHEN** a person uses the Day strip to jump to a time inside a break
- **THEN** the break's separator shows the landing marker and takes focus

### Requirement: Recover a tab after the service restarts
When an authenticated request or session check answers `401` after the tab had a session, and a session check confirms it, the workspace SHALL show that Daysplice restarted with a **Reload** action.
Every failed request SHALL then explain the restart, and polling that needs the session SHALL stop.
**Reload** SHALL warn before it discards unsaved entry or settings changes.
Demo mode SHALL NOT change.

#### Scenario: Return to a tab after a restart
- **GIVEN** an open Day tab whose service restarted
- **WHEN** the person returns to the tab
- **THEN** a notice says Daysplice restarted, the active total still shows, and the tab stops requesting the session, agent proposals and the icon cache

#### Scenario: Save inside the entry editor
- **GIVEN** the entry editor is open after the service restarted
- **WHEN** the person saves
- **THEN** the editor says "Daysplice restarted. Reload this tab to continue." and keeps the draft

#### Scenario: Reload with unsaved changes
- **GIVEN** unsaved entry or settings changes
- **WHEN** the person chooses **Reload**
- **THEN** the notice says reloading discards them and offers **Reload anyway** and **Keep editing**

#### Scenario: A stale CSRF token
- **GIVEN** a tab with a valid session and a stale CSRF token
- **WHEN** a save answers `401` and the session check still succeeds
- **THEN** no notice appears and the existing retry saves the change

### Requirement: Read the Day strip before jumping
Pointing at the Day strip SHALL show a readout naming what is under the pointer, with its clock times, duration, project and category, and whether it is outside the filter.
The readout SHALL say what a click does, SHALL NOT cover the strip's marks and SHALL hide on Escape or when the pointer leaves.
Hovering SHALL NOT fill any part of the strip.
A stretch with nothing recorded SHALL read as such and say which activity it leads to.

#### Scenario: Point at an interval
- **GIVEN** Code Studio from 09:00 to 09:55 assigned to Atlas and Development
- **WHEN** a person points at it on the strip
- **THEN** the readout reads Code Studio, Atlas · Development, 09:00 – 09:55 · 55m and "Click to jump", and the strip shows a dashed outline without a filled block

#### Scenario: Point at a stretch with nothing recorded
- **GIVEN** nothing recorded from 12:00 to 13:00
- **WHEN** a person points at that stretch
- **THEN** the readout reads "Nothing recorded", 12:00 – 13:00 · 1h and "Click to jump to the next activity"

#### Scenario: Outside the filter
- **GIVEN** the project filter is Atlas and Calendar has no project
- **WHEN** a person points at Calendar on the strip
- **THEN** the readout names Calendar and says it is outside the filter

### Requirement: Jump precisely from the Day strip
Selecting a point on the strip SHALL land on the interval under it, or on its session or break separator in **Sessions**, and a click SHALL land on the target the readout names, even between pixels.
The strip SHALL be one keyboard stop whose arrow keys step through the same targets, with Page Up and Page Down moving by a label step, Home and End reaching the ends and Enter jumping.
Its `aria-valuetext` SHALL carry the readout's description.

#### Scenario: Keyboard
- **WHEN** a person tabs to the strip, presses Home and then the Right arrow until Code Studio, and presses Enter
- **THEN** the `aria-valuetext` names each target in turn, and Enter lands on the Code Studio row with the landing outline

#### Scenario: Reach a break separator in Sessions
- **GIVEN** **Sessions** shows a separator for Idle 1h 37m and Unknown 2m from 10:23 to 12:02
- **WHEN** a person steps the strip to it with the arrow keys and presses Enter
- **THEN** the `aria-valuetext` reads "Idle 1h 37m · Unknown 2m, 10:23 to 12:02, 1h 39m" and the separator takes focus with the landing marker

#### Scenario: Click between pixels
- **GIVEN** the pointer rests a fraction of a pixel past the start of an interval, and the readout names that interval
- **WHEN** a person clicks, or Shift-clicks to extend a selection
- **THEN** the list lands on the interval the readout names, or the selection ends at it, not at the interval before it

### Requirement: Use the Day strip on touch
On touch, a tap SHALL jump and show the readout for 2.5 seconds without covering the list, in the strip's label row on a phone.
A jump button SHALL follow the strip for touch screen readers, which have no Enter key.

#### Scenario: Phone
- **GIVEN** a 390 px wide touch screen
- **WHEN** a person taps Code Studio on the strip
- **THEN** the list lands on Code Studio, and the readout shows in the strip's label row above it and goes after 2.5 seconds

### Requirement: Tell gaps apart on the Day strip
Unknown time SHALL keep the Unknown hatch on the strip, idle and hidden time SHALL use a solid thin mark and activity outside the filter a faded mark, at the same positions as before.

#### Scenario: Idle next to unknown
- **GIVEN** ten minutes idle followed by ten minutes unknown
- **WHEN** a person opens Day
- **THEN** the idle mark is solid, the unknown mark is hatched, and both keep their positions and the totals

### Requirement: Select a stretch on the Day strip
In Edited, dragging across the Day strip, Shift-clicking a second point or pressing Shift with the arrow, Page Up, Page Down, Home or End keys on it SHALL select every interval whose midpoint lies in the stretch between the two targets, replacing the current selection.
Watcher seams and folded gaps SHALL NOT be selected, and selecting SHALL NOT change the Observed or Edited totals.
A status message SHALL say what was selected.

#### Scenario: Drag across the morning in Intervals
- **GIVEN** **Intervals** in Edited on a day starting with Calendar at 08:30
- **WHEN** a person drags across the strip from Calendar to Code Studio
- **THEN** the strip shows one band from 08:30 to 09:55, the rows from Calendar to Code Studio are ticked, the batch bar appears and the Edited total stays the same

#### Scenario: Extend with the keyboard
- **WHEN** a person tabs to the strip, presses Home and then Shift with the Right arrow twice
- **THEN** the three intervals from Calendar to Code Studio are selected and the status says "3 intervals selected, 08:30 to 09:55, 1h 25m active"

#### Scenario: Shift-click from the landed row
- **GIVEN** a person clicked Calendar on the strip and landed on it
- **WHEN** they Shift-click Code Studio on the strip
- **THEN** the intervals from Calendar to Code Studio are selected

#### Scenario: Cross a stretch with nothing recorded
- **GIVEN** nothing recorded from 12:00 to 13:00
- **WHEN** a person selects from the interval before it to the interval after it
- **THEN** the intervals on both sides are selected, the band covers the stretch with nothing recorded, and the batch bar assigns only intervals

#### Scenario: Phone
- **GIVEN** a 390 px wide touch screen
- **WHEN** a person swipes sideways across the strip
- **THEN** the stretch is selected without jumping, the batch bar sits below the strip, and a vertical swipe on the strip still scrolls the page

### Requirement: Cancel and clear a strip selection
Escape during a drag SHALL cancel it.
On the focused strip, Escape SHALL hide the readout first and clear the selection when the readout is hidden.
A plain click or tap SHALL still jump and keep the selection.
Observed SHALL NOT select: a drag SHALL do nothing and Shift-click SHALL jump.

#### Scenario: Escape twice
- **GIVEN** three intervals selected with the keyboard and the readout showing
- **WHEN** a person presses Escape twice on the strip
- **THEN** the first Escape hides the readout and the second clears the selection and says so

#### Scenario: Observed
- **GIVEN** Observed
- **WHEN** a person drags across the strip
- **THEN** nothing is selected and the list does not move

### Requirement: Keep the Day strip and the Intervals rows in sync
The strip SHALL show the selected Intervals rows as bands, and the Intervals checkboxes SHALL tick the intervals the strip selects.
Switching between **Sessions** and **Intervals** SHALL keep the selection, and changing the day, device, basis or mode SHALL clear it.

#### Scenario: Untick a row inside the band
- **GIVEN** a stretch from Calendar to Code Studio selected on the strip
- **WHEN** a person unticks Team Chat in **Intervals**
- **THEN** the strip shows two bands, one for Calendar and one for Code Studio

### Requirement: Act on a Day strip selection
The Intervals batch bar SHALL assign the selection, and Undo SHALL revert the whole batch.
In **Sessions**, a notice SHALL show the selection with **Assign in Intervals**, which switches to **Intervals** with it, and **Clear**.
A selection of one band with no activity and no entries SHALL offer **Add entry** for the band's times.

#### Scenario: Assign a stretch and undo it
- **GIVEN** a stretch from Calendar to Code Studio selected on the strip
- **WHEN** a person assigns it to Orbit in the batch bar and then chooses Undo
- **THEN** the three intervals show Orbit, and one Undo returns all three to their previous assignment

#### Scenario: Select in Sessions
- **GIVEN** **Sessions** in Edited
- **WHEN** a person drags across the morning on the strip and chooses **Assign in Intervals**
- **THEN** **Intervals** shows with the same intervals ticked and the batch bar ready

#### Scenario: Add an entry over unknown time
- **GIVEN** unknown time from 10:35 to 10:45
- **WHEN** a person selects only that interval on the strip
- **THEN** the batch bar offers **Add entry** for 10:35 to 10:45, and choosing it opens the entry editor with those times

### Requirement: Keep a busy day's Intervals responsive
On a day with 400 intervals or more, **Intervals** SHALL show its first rows at once and mount the rest in steps that leave room for input, until every shown row is in the page.
The selected row and a row the Day strip jumps to SHALL be in the page before the list lands on them, and returning to a saved scroll position SHALL mount every row first.
On such a day, a row that has laid out SHALL skip layout and paint while off screen, unless it is hovered, focused, expanded, dragged or outlined.

#### Scenario: Open a busy day
- **GIVEN** a day with 5,000 captures and a one-millisecond seam between each pair
- **WHEN** a person switches to **Intervals**
- **THEN** the first rows show before the rest mount, every shown row is in the page once it is done, and ticking a checkbox still responds

#### Scenario: Jump far down a busy day
- **GIVEN** **Intervals** on a day with 5,000 captures and folded seams that is still filling in
- **WHEN** a person clicks the strip near the end of the day
- **THEN** the list lands on the interval under the pointer with the landing outline

#### Scenario: Keep focus rings and pickers whole
- **GIVEN** **Intervals** on a busy day
- **WHEN** a person tabs to a row and expands it to change its project
- **THEN** the focus ring and the project picker draw outside the row without being clipped

### Requirement: Fold short gaps in Intervals
**Intervals** SHALL show no card for an Unknown interval with no window data that is shorter than the fold setting and doesn't continue across midnight, unless it is the selected interval, without changing any total.
A line SHALL say how many gaps are folded and how long they are together, with a control that shows them and folds them again for the visit.
While gaps are folded, the Day strip SHALL give them no target or selection of their own.

#### Scenario: Fold a seam between captures
- **GIVEN** the fold setting at 1 second, Notebook from 09:00:00 to 09:00:08, one millisecond of Unknown time with no window data, and Terminal from 09:00:08.001 to 09:00:16
- **WHEN** a person opens **Intervals**
- **THEN** Notebook and Terminal are next to each other with no Unknown card between them, a line says one gap under a second is folded, and the Unknown total still includes the millisecond

#### Scenario: Fold longer gaps with a higher setting
- **GIVEN** the fold setting at 10 seconds and 4 seconds of Unknown time with no window data between Notebook and Terminal
- **WHEN** a person opens **Intervals**
- **THEN** the 4 seconds have no card and the line says one gap under 10 seconds is folded

#### Scenario: Show the folded gaps
- **GIVEN** **Intervals** with folded gaps
- **WHEN** a person chooses **Show gaps**, opens another day, and then chooses **Fold gaps**
- **THEN** each gap's Unknown card appears in place, the other day shows its gaps too, and **Fold gaps** folds them again

#### Scenario: Keep gaps that aren't noise
- **GIVEN** the fold setting at 1 second, two seconds of Unknown time at 10:00, half a second of Unknown time with window captures but no idle status at 11:00, and half a second of Unknown time at 23:59:59.5 that continues into the next day
- **WHEN** a person opens **Intervals**
- **THEN** all three keep their Unknown cards

#### Scenario: Reveal a folded gap
- **GIVEN** a break of 5 minutes of Idle time and 400 milliseconds of Unknown time with no window data
- **WHEN** a person chooses **Inspect** on the 400 milliseconds in **Sessions**, or **Show in timeline** on it in **Find time**
- **THEN** **Intervals** shows that gap's card selected and focused, and the other folded gaps stay folded

#### Scenario: Jump and select past a folded gap
- **GIVEN** **Intervals** with 400 milliseconds of folded Unknown time just before Terminal
- **WHEN** a person clicks the strip inside the folded time, and then drags across the strip from Notebook to Terminal
- **THEN** the list lands on Terminal with the landing outline, and the selection ticks Notebook and Terminal, counts two intervals and draws one band

#### Scenario: Fold after ticking a gap
- **GIVEN** **Show gaps** chosen and a stretch from Notebook to Terminal selected, including the gap between them
- **WHEN** a person chooses **Fold gaps**
- **THEN** the batch bar counts two intervals and keeps its stretch label

### Requirement: Give Organize a dedicated workspace
Daysplice SHALL expose Organize on desktop and phone at `/organize/autopilot` and its Demo equivalent, with manual tools, run summaries, exceptions, Pause and reversible changes.

#### Scenario: Open Organize without AI
- **WHEN** a person opens Organize directly or from a filtered review
- **THEN** Show manual catalog and rule controls and preserve the return range, basis and filters.

#### Scenario: Inspect and reverse a run
- **WHEN** a person opens a run and reviews individual changes
- **THEN** Show outcomes, actionable exceptions and both rollback choices without making network requests in Demo.

#### Scenario: Protect setup
- **WHEN** a person leaves an unfinished setup
- **THEN** Offer to keep the draft or discard it and return to the previous visit.

#### Scenario: Keep the report shortcut
- **WHEN** a person opens the existing Reports Organize shortcut
- **THEN** Keep the filtered grouping and rule preview available at #organize.

#### Scenario: Manage the catalog without a device
- **WHEN** discovery fails or returns no devices
- **THEN** a person can still edit projects and categories, retry failed discovery and see why rule previews need a device

### Requirement: Reuse saved project and category filters
Daysplice SHALL let people name, pin, rename and dismiss saved filters, and offer up to three recurring combinations after explicit opt-in without ever switching the active selection automatically.

#### Scenario: Reuse a filter
- **WHEN** a person saves a filter and opens it from a different date or Reports
- **THEN** Restore only its project and category, retaining basis and range through reload and navigation.

#### Scenario: Limit automatic choices
- **WHEN** completed activity repeats on different local dates
- **THEN** Deduplicate combinations and exclude dismissed or manually saved views, without counting overlaps twice.

#### Scenario: Protect saved decisions
- **WHEN** an automatic suggestion disappears after a correction or a catalog item is archived
- **THEN** Keep pinned and renamed choices, distinguish missing items and allow archived references for history.

#### Scenario: Keep Demo local
- **WHEN** a person opens the saved views dialog on a phone or desktop
- **THEN** Provide keyboard, theme and narrow layout support without calling the live service in Demo.
