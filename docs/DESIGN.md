# Daysplice design principles

**Time is the main visual element.**
A person should see the shape of the day, find a questionable interval and correct it without losing their place.
Keep this document and the [shared tokens](../src/client/styles/tokens.css) in sync.

## Daybreak

**Shape your time.**
The Glow mark shows the first light of day split by a sharp horizon.
Use the same contrast in the workspace: soft light around the navigation and precise edges wherever the person reads time.

- **Give the light a purpose.**
  Keep the sunrise and its reflection at the header boundary.
  Use a quiet tint for the current total and a solid accent for actions and selection.
  A second glow behind a timeline block could look like more time than the person actually spent there.
- **Keep the data literal.**
  A gap in a strip means a gap in coverage.
  Keep category and tool colors stable, pair them with labels and reserve hatching for unknown coverage.
  The Week overview fill, coverage ring and focus scale encode data, so they don't follow the decorative gradient.
- **Make the next decision easy to find.**
  Give the date and active duration more weight than the controls around them.
  Use system sans, tabular digits and quiet row dividers.
  Reuse the same inset switch for mutually exclusive choices in Day, Week and Reports.
  Keep category dots and project squares beside their names.
  A long label in Week must fit its own column, with the full name available on inspection.
- **Respect the person's settings.**
  Glow is the default accent on first use and after reset.
  Keep existing choices, including Lagoon and custom colors, across view and theme changes.
  Read the resolved appearance from the provider, not a second system preference check.
  Use the working app's tokens under `:root[data-appearance]` so the fixed `/design` references stay comparable.

Use the local [light](../public/assets/daysplice.svg) and [dark](../public/assets/daysplice-dark.svg) marks at 34 px beside the name.
The [16 px favicon](../public/assets/daysplice-favicon.svg) has a wider gap so the horizon survives at tab size.
Keep the artwork independent of the accent picker.
The adjacent wordmark already names the home link, so the image has empty alt text.

### Design review for CodeRabbit and contributors

Review the changed view against these principles and the [review checklist](#review-checklist).
Flag regressions with the changed line, affected state, visible consequence and smallest correction.
For example, a badge spilling into Tuesday can make Monday's work look like a Tuesday assignment.
Check saved accents, focus, selection and narrow layouts when the change affects them.
If the diff alone can't establish the result, request the specific synthetic screenshot or browser check instead of claiming a failure.

Label a useful refinement **Optional design suggestion** and explain which task it would make easier.
For example, if several controls compete with the active duration, suggest which secondary action to de-emphasize.
Skip taste-only comments and keep suggestions separate from blockers.

## Shared controls

Compose `control` from `src/client/ui/SegmentedControl.module.css` for mutually exclusive choices.
Keep the label, selection semantics and keyboard handling in the consuming view.
Use `aria-pressed` for grouped buttons and `aria-selected` for tabs.
Check the working appearance at `/design/controls` with `npm run dev:client`.
The development gallery uses local controls without a service connection and shares the app’s saved appearance.
Keep the fixed `/design` snapshots independent.

Every `<details>` uses the shared disclosure style in `src/client/styles/global.css`: a chevron that points right when closed and down when open, the focus ring and a 44 px target.
It has zero specificity, so a component can restyle its summary, and a toolbar summary with its own icon, such as **How to review**, opts out of the chevron.
A secondary button with an icon centers the icon on its label with the same gap as the primary buttons.

### Project and category fields

Reuse `OrganizationPicker` for both fields, including [entry editors](images/organization-picker.webp), [session assignments](images/session-picker.webp), Work Blocks and rules.
Use the same control in filter mode across ranges.
The working Day reference gives both filters the same width so that selecting a longer name doesn't move the next control.

- Keep the selected ID separate from the search text.
  Show the name beside its color, and match any part of the name.
  Use the arrow keys to move, Enter to confirm and Escape to close just the list.
  Tab or a click outside the field cancels the search.
- Offer **Create** only for a new name in an editable assignment field.
  Show the suggested color before saving.
  `suggestOrganizationColor` starts from the normalized name's hash and skips to the least used color among active items of the same kind.
  Save the color once, respect manual choices in the catalog and never recompute it when renaming.
- In the catalog, mark items that share a color with another active item of the same kind with a dashed text badge that names the other item, so the cue doesn't depend on color.
  Offer a one-step fix such as **Use Mint** only when an unused color exists, and never recolor on its own.
  Swatches that another item uses get a small notch, and their label names the item.
  Compare the [shared color badge](images/shared-category-colors.webp) with the [dark phone layout and a custom accent](images/shared-category-colors-mobile.webp).
- Pass the options that describe the action, such as **Keep mixed** for a batch or **Inherit from rules** for a Work Block.
  Filters include archived history, **All** and **Unassigned**, but never write to the catalog.
- Keep the list clear of scrolling cards, the phone keyboard and dialog edges.
  Check `e2e/organization-picker.spec.ts` and the 200 similar names at `/design/controls?sample=catalog`.

## Working examples

Run `npm run dev:client` and open the [gallery](images/gallery-index.webp) at `/design/controls`.
Choose a workload to open the actual workspace, including the editor, inspectors and report controls.
For example, compare **Quiet day** with **Dense day** to see what happens when three captures become 10,000.
Check that the [fragmented phone example](images/gallery-fragmented.webp) shows the first session without scrolling.
Use **Partial day** to check the difference between missing coverage and **Empty day**, or **Offline** to check recovery with **Retry connection**.

The example stays in the URL while you switch views.
Reload to reset the activity and edits, or select the example name to return to the gallery.
Appearance preferences survive a reload just as they do in the app.
If you open a gallery link in the built app, it shows the fixed synthetic showcase instead of your activity.

Add a case to `src/client/design/workloads.ts` with fixed dates and invented names.
Reuse the demo client and the working controls instead of copying a form or chart into the gallery.
Check the expected counts and totals in `tests/client/workloads.test.ts`.
Run `npm run test:e2e -- workload-gallery` to check keyboard selection, saved appearance, reduced motion, phone safe areas and local edits without service requests.
Keep shared control styles in `src/client/ui` and extend `tests/boundaries/daybreak-styles.test.ts` when another view adopts them.

## Busy phone check

Open Day on a phone and keep the date, active total, basis and first activity in reach.
Tap the total to focus the matching breakdown below the list.
Show the full day total even while filtering and label matching time separately.
Keep Day, Week and Reports visible and put longer ranges, device and organization tools in More.
At high zoom or low height the navigation returns to the page flow so it cannot cover the workspace.

After `npm run build`, run `npm run test:e2e -- -g 'fragmented phone|phone basis'`.
The first check creates 3,000 synthetic captures with short gaps and verifies the first session starts within 320 CSS pixels at 390 by 844.
The second checks keyboard focus, custom accent, navigation, filters and both themes in the demo.

## Review workspace

On desktop, the masthead switches tasks and the control beside the date chooses a range.
**Review** returns from Reports to the last review range in this visit.
Use the existing Appearance dialog for visual settings.
On phones, keep the frequent Day and Week shortcuts beside Reports and put longer ranges in More.

Rules and Projects & categories open over the current timeline.
The preview date belongs to the rule draft so changing it leaves the reviewed date and URL alone.
Escape and Close ask before discarding a changed draft, with Keep editing first.
Keep approvals in a separate scrollable panel so a person can still switch between the timeline and reports to check the result before undoing it.

The [desktop](images/review-workspace.webp) and [mobile](images/review-mobile.webp) screenshots use the synthetic demo.
Older task examples below show the interaction, not the current palette.

Daysplice helps you find a stretch of time and correct it without losing your place.
On the old desktop layout the timeline stopped growing at 620 px high, even if there was another screen of activity to review.
Day and Week now use the remaining desktop height and keep independent scroll positions.
The summary scrolls separately so a long list of applications doesn't push the calendar off screen.
Use **Full width timeline** to give the calendar the whole row.
On phones, Day scrolls with the page and the time strip stays in reach above the rows.
The summary follows the calendar.
Week keeps its own scroll area so the date headers and time ruler stay visible when you move through the grid.

The regular workspace has no data source switch.
When ActivityWatch is unavailable or there are no watchers, **Open Demo mode** takes you to `/demo`.
The header identifies sample data on every screen size and **Exit demo** returns to the local workspace.

Each cut in the day strip marks an actual interval boundary.
Keep a visible focus ring even when a block is selected.

**Appearance** follows the system by default and applies the saved surface before the app renders.
Choose light or dark, a cool, neutral or warm surface, a preset or custom accent and comfortable or compact day rows.
These choices and the timeline color key go into `daysplice.appearance.v1` in local browser storage.
We adjust the accent for contrast when rendering and keep the original value so switching themes doesn't change the person's choice.
Charts read the same tokens again when the palette changes.
Categories keep their assigned color families and text labels across views.
Focus has a separate blue to orange scale with a labeled midpoint.

**Settings** (`/settings`, `/demo/settings`) provides one sectioned workspace view for **Appearance** (live-synced with the header palette dialog), **Icons & privacy** and **Review** (persisted to owner-only `config.json` via `/api/v1/settings` or in-memory in Demo), **Data & storage** (read-only resolved paths and `0600` status), and **AI & MCP** (read-only local token status).
Desktop shows **Settings** in the masthead tool strip (collapsing to an icon at `<= 1120px`); phones place it inside **More** so the Day masthead and busy-phone height budget remain unchanged.
Opening `/settings` never contacts ActivityWatch, preserves active device, basis, filters and return range across **← Back to review** and browser Back/Forward, and protects unsaved drafts with the shared discard confirmation dialog (**Keep editing** focused first).
**Review** includes **Fold Unknown gaps shorter than** (`review.foldGapsUnderSeconds`, whole seconds from `0` to `60`, default `1`, where `0` folds nothing), with inline validation on blur and save that keeps entered text in place and pairs the error message with an alert icon.

## Find a time

Use the clock in Day or Reports, or open the [Week agenda](images/week-agenda.webp).
The same dialog opens as a bottom sheet on phones.
Start with the matching active total and separate idle and unknown durations.
Selecting an interval replaces that summary with its original bounds, assignment and an action to reveal it in context.
Closing the dialog leaves the original date, scroll position and selection alone.

The date buttons compare matching active time with the busiest date in the range.
Their accessible names include the duration.
The ruler uses elapsed time, so repeated hours have distinct positions.
Use arrow keys to move a minute or hold Shift to move a second.
Zoom to 60 or 15 minutes around the selection without enlarging short captures relative to their neighbors.

For example, [find 09:30](images/find-time.webp) on Monday 9 March in the demo.
The 09:00 to 10:00 window shows five minutes of Terminal, but selecting it still opens the original ten-minute capture.
A blank area can mean there was no match for the filter.
Only show the unknown hatch where the source actually reports unknown coverage.
Heatmaps hatch a bin only when it misses at least one second of coverage other than one-millisecond watcher seams (`hasMissingCoverage`), because shorter gaps are timing between captures.
Tooltips and tables still show the exact Unknown time.

Run `npm run test:e2e -- time-inspection` after building to check the agenda, clock changes, privacy and the return from Day to Reports.
The working Day references include the clock shortcut in place of a second time zone label at laptop widths.
Keep the zone visible in the inspector.

## Optional review queue

Keep the [Day queue](images/review-queue.webp) and [Week queue](images/review-queue-week.webp) inside the clock dialog.
Opening the queue is optional.
Show the reasons separately without a combined score, warning count or total.
For example, 15 minutes without a project or category appears under both headings but contributes only 15 minutes to active time.

Count repeated assignments only when the same tool or site has the same explicit project or category on distinct captures.
Do not count automatic rule matches or fragments of one capture split by midnight or a manual entry as repeated work.
Filters apply to activity, while idle, unknown time and isolated one-millisecond watcher gaps still describe the full range.
Keep adjacent pieces of a gap across midnight and gaps in incomplete reads under unknown coverage.
Keep pending proposals separate and label their scope across devices.

Show six supporting intervals per page.
Use the original timeline, session and approval controls for the next action, without exposing a private title or note.
Check the queue in `e2e/review-queue.spec.ts`, the dense gallery in `e2e/workload-gallery.spec.ts` and the approval path in `e2e/mcp-proposals.spec.ts`.

## Read a busy timeline

[Day sessions](images/day-sessions.webp) and the [Week overview](images/week-overview.webp) use the same resolved intervals as **Intervals**.
Day starts grouped above 80 intervals and Week above 240, or when either has at least three one-millisecond gaps.
Choose the initial scale once so an edit or refresh cannot switch views under the person reading the timeline.

- Day groups adjacent captures on one local date. A different project, category or fallback tool that lasts at least three minutes can start a new session after three minutes of active time.
  A leading glance stays with the following work.
  Start another session at the next capture after 45 minutes, never split a single capture just to fit the limit.
  Idle, substantive missing time, hidden spans and saved entries stay separate.
- Idle and Unknown time between sessions reads as a slim separator, such as "Idle 13m", in place of the divider between the sessions around it.
  Adjacent gaps share one separator that names each kind lasting at least a second, and a gap in which neither kind reaches a second gets none.
  A break of an hour or more is taller, at body size, with its start and end times.
  The rule is dashed like the Intervals gap cards, and Unknown time uses the Unknown hatch.
  Each separator is a disclosure button named with its label and clock times, at least 24 px tall with a pointer and 44 px on touch, and it opens to the gap's intervals with **Inspect**.
  A session's summary line only mentions Unknown time from one second.
- The strip follows the leading tool or category of each group. Expand a group for session-level Project and Category batch assignment and the underlying activity, 16 items at a time.
  Three or more consecutive sub-second captures share a [quick switches summary](images/quick-switches.webp).
  Show tools, time bounds and active duration before expansion, then eight switches with millisecond times per page.
  Use the page number to jump to a later capture in Day or Week.
  Paging only changes what you see, never the assignment scope.
  **Assign session** writes atomic Edited field overrides across the session's active runs (preserving mixed fields via **Keep mixed** or **Only unassigned**, plus **Reset to auto**).
  Individual **Edit** still targets a single member, never a session envelope.
  **Inspect** opens **Intervals** with that member selected for evidence, movement and resizing.
- Week uses a table of 30-minute clock slots. The fill represents active time in the slot, not the number of events.
  The leading tool or category gives the slot its color.
  The overview marks repeated and skipped slots, and **Intervals** separates repeated times in chronological order.
  Opening a 30-minute slot exposes **Assign this half hour** (active runs clipped to the slot's bounds, including both occurrences of a DST repeated slot, leaving idle/unknown spans untouched and keeping saved entries that extend beyond the slot opt-in).
  Choose **Show 24 hours** to include the time outside the active range.
- **Intervals** supports checkbox and Shift-click multi-select in **Edited** view with a sticky batch assignment bar; idle, unknown, and hidden intervals stay untouched, and **Observed** stays strictly read-only.
- Project and category changes alone use assignment overrides (single or atomic batch). A different label, note or timing still creates a correction.
  Saving a reverted capture makes no change.
  Exact interval details keep fractional seconds. A positive duration below a second reads as **<1s**.

Try the [Day example](images/quick-switches-day.webp) at `/design/controls?sample=switches` in development.
The 480 captures last two minutes in total.
Open page 60 and check that the final row starts at 09:01:59.750.
Compare it with `/design/controls?sample=session`, where the same number of four-second captures takes 32 minutes.

### Interpreting reports

Without categories, ribbons and the breakdown start with tools, not a single Unassigned result.
Dense ribbons open the date as a whole, and supporting tables page through 25 intervals at a time.
With more than ten legend entries, the first five stay visible and **Other** expands to the remainder.

A reported one-millisecond Unknown boundary can link captures for analysis unless an incomplete read covers it.
It never counts as active time.
A bare browser interval of up to a second beside its own site is excluded from switch and focus calculations based on observed evidence alone, regardless of project or category assignment.
Its original browser attribution stays in the totals.
Category focus scores use only classified time, and the summaries distinguish scored duration from total activity.
With no eligible time the score is unavailable, not zero or perfect.

## Reading and correcting time

The strip above Day shows the elapsed time between the first and last intervals, including gaps.
It widens to whole clock steps, such as 00:00 to 18:00 in three-hour steps, so each of its at most eight labels sits at its true time.
Across a daylight-saving change a step holds more or less real time, and its label column is wider or narrower to match.
Pointing at the strip shows a readout with the interval, or the session or break in **Sessions**, its project and category, its times and what a click does.
A dashed outline and a thin cursor mark the target, and nothing fills the strip on hover.
The readout floats above the strip over the toolbar, and where the strip sticks to the top of the page it takes over the label row, so it never covers the rows.
Click to jump to the target under the pointer.
The jump uses the position where the press was released, because Chromium rounds a click's own position down to a whole pixel, and on a busy day that can be the interval before the one the readout names.
An uncovered stretch leads to the first, next or last activity.
The strip is one keyboard stop: the arrow keys step through the same targets, Page Up and Page Down move by a label, Enter jumps, and a **Jump to the chosen time** button follows it for touch screen readers.
On a phone, a tap jumps and the readout confirms where for 2.5 seconds.
A short outline shows where you landed.
In Edited, dragging across the strip, Shift-clicking a second point or pressing Shift with the same keys selects the intervals in that stretch, and a new stretch replaces the selection.
The stretch snaps to whole intervals, the same ones the Intervals checkboxes tick, and the strip shows the selected intervals as apricot bands with a light fill, drawn over the marks like a chart brush.
While dragging, the readout shows the stretch and "Release to select", and a status message says what was selected.
Escape cancels a drag, and on the focused strip it hides the readout first and then clears the selection.
On touch only a mostly sideways swipe selects, so a vertical swipe still scrolls the page.
The Intervals batch bar assigns the selection, and offers **Add entry** when the selection is one stretch of idle, unknown or hidden time.
**Sessions** pins one session at a time, so it shows a strip selection in a notice with **Assign in Intervals**.
Where the strip sticks to the top of a phone, the batch bar sticks just below it.
**Color by** switches the strip, Day rows and Week blocks together.
Tool colors match the application list, with the accent for manual time.
Category colors match the category list, with a neutral color for unassigned time.
Thin marks identify gaps: solid for idle and hidden time, and the Unknown hatch for unknown time.
The list gives the exact times, duration and assignment for each interval, including short events that don't fit on the strip.
**Intervals** folds Unknown gaps with no window data shorter than `review.foldGapsUnderSeconds` that don't continue across midnight, unless a gap is the selected interval (so **Inspect** from **Sessions** and **Show in timeline** from **Find time** still land on it), without changing Observed, Edited or Unknown totals.
When gaps are folded or temporarily shown, a quiet tabular-digit line above the rows gives the count and combined duration (for example, "3,000 gaps under a second folded, 3s in all") with a **Show gaps** / **Fold gaps** action button in the `gapActionButton` style (no `aria-pressed`, at least 44 px tall on touch, with `scroll-margin-block-start` clear of the sticky phone strip).
The **Show gaps** choice lasts for the visit across days, clears the saved scroll offset and keeps the top visible row in view; **Fold gaps** folds them again and drops folded gaps from the Day selection.
While gaps are folded, the Day strip builds **Intervals** targets from the shown rows (`intervalStripRows`), so folded time belongs to the row after it, keyboard stops skip folded gaps and kept watcher seams, and strip selections, Shift-click ranges and batch-bar stretches skip folded gaps (`stripSpanBounds`); jumps find their row by `data-span-index`, and a gesture drop marker on a folded row moves to the next shown row or to the bottom of the previous one at the end of the day.
On a busy day, **Intervals** shows its first rows at once and mounts the rest in short steps, always including the selected row and a row the strip jumps to.
Once a busy day's row has laid out, so the browser remembers its real height, it skips layout and paint while it is off screen.
A row that is hovered, focused, expanded, dragged or outlined stays uncontained so its focus ring, outline, resize grips and pickers draw in full, and a smaller day has no containment at all.
Every row still ends up in the page, so Tab, find in page and screen readers reach the whole list.
App and website icons render through `<ToolIcon>` (`alt=""`, zero layout shift) in two size tiers: `size="tile"` fills the full `40px` Day Sessions and `34px`/`24px` Day Intervals icon tile containers, while `size="compact"` renders `18px` inline beside table and inspector labels.
In Live mode, icons resolve server-side through loopback `/api/v1/icons/{site|app}/*?v=<cacheVersion>` (never directly from third-party browser URLs), checking local OS app bundles (128px Retina PNG with 64px fallback), the bounded `<dataDir>/icon-cache/` disk cache, and configurable public-domain online sources (`auto` / `duckduckgo` / `google`, enabled by default and toggleable off in Settings or `daysplice config set icons.fetchOnline false`) behind a strict public-domain and lookup-pinned SSRF firewall.
When a raster icon loads inside a tile, the outer tinted container drops its background so there is never a double frame: native/curated app icons fit the tile edge-to-edge without an extra white sticker, while website favicons fill the tile cleanly on `--ds-icon-plate` (`--ds-icon-tile-pad`) so dark monochrome logos remain legible on dark surfaces. Private/internal hosts, offline misses, and `/demo` use local bundled vector icons or `toolIdentity.ts` glyphs with zero external requests, and disabling `icons.enabled` in Settings or the CLI reverts cleanly to monochrome glyphs.
On macOS the local lookup lists the direct entries of `/Applications`, `/System/Applications` and its `Utilities` folder, `/System/Library/CoreServices` and its `Applications` folder, and `~/Applications`, so Finder and Dock show their own icons without a recursive scan of `/System`.
A miss answers `204 No Content`, so the browser logs nothing and the glyph appears in its place.
When lookups fail, the Settings icon cache card counts them by reason.
Certificate and connection failures add an attention note with the same soft-accent background and left edge as the Rules scope note, because the person can act on them.
A site without an icon is normal and only appears in the counts.
Compare the [desktop card](images/icon-lookup-notes.webp) and the [dark phone card with a custom accent](images/icon-lookup-notes-mobile.webp).
Multi-tool Day Sessions (with two or more secondary apps or sites), Quick Switches rows, and grouped `Other` attribution rows across Reports (Breakdown, Treemap, Insights Day Ribbons) and long-range Horizons (`Apps & sites`) consistently show a decorative fanned card-deck stack (`<ToolIconStack>`, `aria-hidden="true"`, up to `5` overlapping `22px` cards with surface cutout rings and an unobstructed `+N` overflow pill); hovering gently fans the deck open (honoring `prefers-reduced-motion`), and disabling `icons.enabled` hides the stack.
Expanded session and Week Overview subitems (`MemberRow`), Find Time agenda rows, Review Queue items, Reports supporting interval tables, Treemap child rows, and Insights tool legends consistently pair `<ToolIcon size="compact" />` (`18px`) with any existing color-coded indicator dot or bar.
Non-active rows consistently use distinct semantic glyphs across Day Sessions, Day Intervals, Find Time, and Review Queue: a steaming coffee cup (`idle`) for Idle, a question circle (`unknown`) for Unknown, eye-off (`hidden`) for Hidden, and pencil (`manual`) for Manual entries, while the Dark theme toggle uses a dedicated crescent `moon` glyph.

**Edited** and **Observed** each show the selected day's active time and its own coverage breakdown.
Never add them together.
A manual entry replaces covered time in Edited only.
Keep idle, hidden, unknown and missing coverage distinct.
An unavailable total is different from an empty day with zero minutes.

In **Edited**, use **Edit** at the top of the Week inspector or next to a [report interval](images/contextual-edit.webp).
The report stays open and only the selected local day loads for editing.
A saved entry that crosses midnight opens with both dates, not just the hours on the selected day.
If the interval or revision changed, refresh before editing it.
On phones the time and Edit action come first, with the project and category on separate lines.
**Open in Day view** remains available for inspecting surrounding activity.
**Observed** stays read-only.

Use **Edit** to change a saved entry or correct a capture without opening its private details.
Expand the row to inspect sources, assign fields, split, merge, restore or delete.
Keep titles and notes out of the DOM until the person asks to see them.
A failed save keeps the draft, and a collision requires an explicit choice before saving.
The editor opens over the timeline so cancelling can return focus to the same interval.
If you changed the draft, Escape or Cancel asks whether to discard it.
**Keep editing** has focus by default.
If another tab changes the same entry, the editor keeps your draft but blocks saving over the newer version.

Type a new name in **Project** or **Category** and choose **Create**.
Creating the item saves a separate catalog revision and selects its returned ID.
Cancelling the entry leaves the item in the catalog.
Undo reverses one revision at a time.
If the item saves but the next read fails, **Retry refresh** reloads the timeline without creating a duplicate or clearing the draft.
Rename, recolor, archive and restore items in **Projects & categories**.
Archived items stay on existing entries but aren't offered for new assignments.
Assigning a field directly on a captured span changes only Edited and doesn't create a fixed entry.
**Captured Work Blocks** group a stretch of captured activity into a stable edited session (with optional custom label, collapsed private note, Project/Category inheritance or override, resize/snap, split, merge across idle breaks, and active-only hiding) without replacing underlying app and website attribution or turning idle breaks or 1ms watcher seams into active time.
Inline batch assignment on a suggested Day Session pins it as an unlabeled Work Block; **Edit session** / **Edit block** opens the unified modal (`WorkBlockEditor`) with private notes hidden behind **Show private note** / **Add private note**, explicit exception-replacement and deletion previews, and a **Convert to claimed entry** warning showing the exact active-time delta and tools that would become Unattributed.
In Week Overview, a half-hour drawer lists touching Work Blocks with their full bounds (**Edit whole block**) and offers **Create Work Block** for unclaimed active runs; in Day Intervals, contiguous multi-select exposes **Group as Work Block** while scattered selections explain batch-classification only.
View, date and report range belong in the path, with `/demo` identifying the synthetic workspace.
Changing the view, date or device creates a history entry.
Project, category and basis stay in the query and update the current visit, as do jumps to sections within Reports.
Back and Forward restore the visit without reloading the demo client.
Keep API query parameters separate from workspace navigation.

Week keeps seven local dates aligned.
The bar under each date represents active time as a fraction of that local day, including 23 and 25 hour days.
Use **Jump** to reach the first available time in an hour, including repeated hours.
The selected interval appears beside the grid on desktop or below it when the grid takes the full width.
Keep overnight continuations linked across dates and show both ends in the inspector.

Drag a block to move it or drag either edge to resize it.
Preview the exact time and duration, affected dates and any conflict before applying a change.
Keep the exact time fields, quick adjustments and keyboard controls available as alternatives.
Alt and the arrow keys move the block, Alt with either bracket adjusts the start and Alt with minus or equals adjusts the end.
Enter applies a keyboard change and Escape cancels it.

## Assignment suggestions

Keep suggested assignments and rules inside Rules. Sort assignments by eligible time and use checkboxes to review a selection.
New project and category names belong to Organize in Reports, next to the groups they name.
Show each rule's match count, changes and manual conflicts, with dated examples under **Before and after**.
Keep the all-history confirmation next to **Accept rule**. Send edits to the existing rule builder.

## Title my day

Keep **Title my day** beside the session count on Edited Day. Use a short suggestion row below each eligible header, with buttons outside its disclosure control.
Put the summary and batch checkboxes in the review panel. The inline title and the panel share one edit so the person can switch between them.
Mark stale items **Out of date** and keep dismissal available. Use the existing timeline Undo for the whole selection.

## Connect external agents

In the MCP tab, keep the registration command and agent configuration separate. Wrap snippets at phone widths, provide a copy button for each and announce clipboard success or failure. Show the default scopes next to the commands.

## Autopilot

Keep setup, the first preview and run history in the AI settings tab. Show the provider, device and limits beside the confirmation. The header offers Pause while active.
Use the shared AI panel, wrapping action rows and touch targets. Keep individual changes in a disclosure so long runs stay readable on a phone. Mark generated labels in the session header and show rejected runs in the review queue.

## Daily brief

Open the Assistant from the Edited day total, where people already check the time they spent.
The button adds one row to the desktop summary. On phones the active time links to the same control below the timeline.
The panel uses the approvals header, scrolls inside the summary rail and keeps the timeline available during a run.
Give the heading focus on open. Escape and Close return focus to the button.
Keep citations next to the text. Each one focuses the collapsed session with a visible landing marker, even when the day was showing intervals.
Keep the copy fields editable and show **Out of date** beside the manual regenerate action.

## Settings: AI & MCP

Use the Daybreak segmented control for Providers, Data, History and MCP.
Arrow keys, Home and End move between tabs, and switching tabs keeps both settings drafts.
Provider cards show availability, labeled Model and Effort controls, and a synthetic connection test with inline recovery.
Keep the master switch off initially.
In Demo, label the synthetic provider and build previews locally.

Data shows shared defaults and per-feature choices separately.
Use labeled checkboxes with touch-sized rows and a responsive grid using `--ds-ai-field-min`.
Keep the raw packet out of the DOM until the person expands it.
Show the size, excluded time and any compaction next to the preview.
Only clearing history needs a second click because deleting the run records is permanent.

## Fixed showcase examples

`/design` keeps the original dark reference palette and typography so the six approved snapshots remain comparable.

Use the category tokens in `src/client/styles/tokens.css` for blocks, filters and the chart legend. Development uses teal, Research violet, Code review sky, Meeting rose and Study gold. Unassigned activity uses gray and still counts toward Observed. Keep the text labels visible when filtering. Dim the background of other blocks without reducing text contrast.

An apricot outline and two grips identify selection. A separate near-white ring sits 2 px outside keyboard focus so you can see both on the same block. The grips in the showcase preview the two resize edges. They don't change the interval.

Open `/design` and choose an example in the header. The screens use prepared intervals from Studio Workstation in `fixtures/synthetic/dense-week.v1.json`. The labels and assignments are invented. The Observed total covers the selected date, even in Week. Choose a category in the legend to highlight its blocks. Percentages round independently.

Day shows the start of each interval. Week aligns the same times across dates and keeps the ruler in place when you scroll sideways. The examples expand short blocks to fit their labels and compress empty periods. Read the duration on the block for elapsed time. On phones, selection details sit below the timeline and above the legend.

## Watcher report

Use the Watchers choice in Find time and Week agenda so the selected day, timezone and filters stay in view.
Use a table with wrapping values, exact durations and the standard pager instead of a stacked chart because field values can overlap.
Keep instant observations separate from measured time.
Use the same picker, intent preview and Undo as a batch assignment.
Leave the table readable in Observed and when coverage is incomplete.

## Watcher context controls

Keep the global watcher switch visible with the other AI Data controls.
Let people expand the field list and scan one day without contacting a provider.
Group field controls by watcher and type, with the selected mode next to each name on desktop and below it on narrow screens.
Reuse the Data panel, Daybreak control tokens and existing draft, save and preview states.
Signal limited context in the packet inspector without exposing field values until the person expands the JSON.

## Watcher details

In Day and Week, use the shared workspace dialog for watcher evidence (#165).
Keep captured fields out of the page until the person requests details and expands an event.
Group events under the watcher client, type and bucket ID so two profiles with the same name remain distinguishable.
Show the role in words, with the reporting timezone in the header and exact offsets on expanded timestamps.
Stack roles above times and field names above values on a phone.
Use the existing Daybreak accent, focus ring and sheet tokens, and keep the close action within reach while scrolling.
Render arbitrary text and nested JSON without links, markup or remote images.

## Attribution and rules

In optional browser website attribution (#14), when ActivityWatch `web.tab.current` evidence matches a confirmed-active foreground browser on the same device, Day cards, Week blocks, and the Selected Interval Inspector display the attributed `site` host as the primary label, with Day cards and the Week Selected Interval Inspector adding a quiet `via <Browser>` metadata indicator alongside it, while the sidebar switches from `Applications` to `Apps & sites` so each attributed site replaces the corresponding browser app duration without double counting. Unmatched intervals, private/incognito tabs, non-web schemes (`about:`, `chrome:`, `file:`, extensions), and devices without web watchers fall back cleanly to the browser app name without inferring URLs from window titles. Sanitized `scheme://host/path` URLs (with credentials, `?query`, and `#fragment` stripped before matching or preview) remain absent from the DOM until a person explicitly expands window details and render as plain wrapping text (`.sourceUrl`), never clickable links.

In **Rules** (#15 and #16), each field uses its manual assignment first, then the first enabled matching rule, otherwise Unassigned.
Observed only uses automatic assignments.
Split consecutive intervals from the same app whenever the project or category changes.
Show the winning rule and matched pattern, or the overridden rule, in expanded Day rows and the Week inspector.
Use **Reset to automatic** to remove the override.

Keep **Up** and **Down** accessible by keyboard, validate each condition as it changes and let the person test a sample immediately.
The dry run covers the selected day, week or custom range.
Show the four metrics, per-rule results and before and after examples without revealing private window titles.
**Apply ruleset to all history** requires a matching preview.
Reject a stale preview with `409 revision-conflict` and preserve manual overrides on Undo.

## Compare and update reference images

The [six PNGs](../e2e/__screenshots__/chromium/showcase.spec.ts/) show Monday 9 March 2026 with Atlas timeline selected in Day and Week. Each capture starts at 1440, 1024 or 390 px wide and 900 px high. It includes the full page with the timeline at its initial scroll position.

The [working Day images](../e2e/__screenshots__/chromium/working-references.spec.ts/) show the same date in `/demo` at 1440 px in light mode and 390 px in dark mode.
These capture the first viewport so moving the first activity below the fold is visible in review.

1. Run the [Linux reproduction command](../README.md#local-reproduction) from the repository root. It uses the same Chromium build, fonts and CPU architecture as CI. Native runs still check keyboard use, layout, contrast and motion.
2. Inspect the expected, actual and diff images in the [Playwright report](../README.md#failure-artifacts). A normal comparison fails on a missing or changed image and leaves the reference untouched.
3. For an intentional working view change, use the same Docker command with `npm ci --ignore-scripts && npm run build && npm run test:e2e -- working-references.spec.ts --update-snapshots=all` as its final shell command.
   Only substitute `showcase.spec.ts --grep reference` when changing the fixed showcase itself.
   Check the diff against the previous version and run the original comparison again.
4. Attach the synthetic candidates and any changed example states for review. Explain the decision here and include only approved references with the change.

Where Docker runs amd64 through qemu, as on an Apple Silicon Mac without Rosetta emulation, Chromium can crash at launch in that container.
Push the branch instead. When the comparison fails in CI, the failure artifacts hold the `-actual.png` images from the same pinned image.
Review them as candidates in the same way before committing them as references.
If your network blocks `registry.npmjs.org`, pass your npm mirror to the container with `-e npm_config_registry=<url>`.

## Interaction

1. **Anchor the view.** Keep Today, previous/next, date range and Day/Week near each other. Carry the selected date, filters and scroll position across drill-down and back. Keep the time ruler visible.
2. **Make edits predictable.** Distinguish the move region from both resize handles. Show a ghost at the destination, exact times, duration and conflicts. Escape cancels. Undo restores the previous state. No action may require dragging or hovering.
3. **Keep detail close.** Select a block to inspect its sources, category, rule and changes in place. Collapse private titles by default. Allow an exact date/time edit even for tiny entries.
4. **Respect narrow screens.** Prioritize the day and active selection. Keep the week usable by scrolling dates with fixed time labels. Replace crowded chart labels with a linked, sorted list. Keep filter access and the back action visible.
5. **Handle uncertainty honestly.** Distinguish loading, empty, offline, partial coverage and failed save. Keep edits visible on failure and offer a retry. Honor reduced motion.
   When the local service restarts under an open tab, a sticky notice at the top of the workspace says so and offers **Reload**, because only a page load issues a new session.
   It warns before discarding unsaved entry or settings changes, every failed request inside a dialog gives the same explanation, and polling that needs the session stops.

## Reports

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
The [examples](images/report-insights.webp) use the sample rules in `/demo`, not personal activity.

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
  Nothing in Organize leaves the browser unless the person approves an AI names preview.
- **Name new projects and categories** sits between the meter and the groups, with the soft accent and the sparkle used for the inline session title.
  Keep that light off the meter and the share bars, so a suggestion never reads as data.
  **Suggest names** and **Send and get names** share one place, and **Cancel** keeps its own place through every step, so a late click never lands on Send.
  The preview, notes and errors line up with the heading text and drop the indent under 480 px of panel width.
- A suggested name sits on its group's card, above the rule line, with the rationale, **Create and review rule** and **Dismiss**.
  Both are secondary buttons, because a card can hold two suggestions beside **Review rule**.
  Under 560 px of card width the buttons stack at full width.
  After a send, a status says how many names wait on the groups below, because they are often below the fold.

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

[**Graph**](images/report-graph.webp) ([phone](images/report-graph-phone.webp)) answers "How do your tools connect?" for the same range, device, basis and filters as the rest of Reports.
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
When a block spans several [rows in a busy week](images/dense-selection.webp), keep its label below the date header until the block ends.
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

## Review checklist

- [ ] Check the header and tab at actual size in both themes.
  Switch to a saved accent and confirm you can still distinguish the selected range, keyboard focus, category colors and unknown time.
- [ ] Compare the same synthetic day and week at 1440, 1024 and 390 px widths. Include dense, sparse and missing data, long labels and a midnight crossing.
- [ ] Verify keyboard focus, non-drag editing, screen-reader names, reduced motion and zoom at 200%. Check contrast of normal text at 4.5:1 and critical graphic boundaries at 3:1 or better.
- [ ] Compare dates, totals, colors and selected intervals across views. Check an empty and an offline state.
- [ ] Attach synthetic screenshots to UI changes. Explain intentional visual changes and update shared tokens and this guide together.
