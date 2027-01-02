# UI feature decisions

This page records how each screen in Daysplice resolves its own trade-offs, so a later change does not reopen a decision by accident.
Start with [DESIGN.md](../DESIGN.md) for the principles, the Daybreak theme and the shared controls.

Boundaries and invariants belong in [AGENTS.md](../../AGENTS.md).
Visual review criteria belong in [DESIGN.md](../DESIGN.md#design-review-for-coderabbit-and-contributors).

## Review workspace

On desktop, the masthead switches tasks and the control beside the date chooses a range.
**Review** returns from Reports to the last review range in this visit.
Use the existing Appearance dialog for visual settings.
On phones, keep the frequent Day and Week shortcuts beside Reports and put longer ranges in More.

Rules and Projects & categories open over the current timeline.
The preview date belongs to the rule draft so changing it leaves the reviewed date and URL alone.
Escape and Close ask before discarding a changed draft, with Keep editing first.
Keep approvals in a separate scrollable panel so a person can still switch between the timeline and reports to check the result before undoing it.

The [desktop](../images/review-workspace.webp) and [mobile](../images/review-mobile.webp) screenshots use the synthetic demo.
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

Use the clock in Day or Reports, or open the [Week agenda](../images/week-agenda.webp).
The same dialog opens as a bottom sheet on phones.
Start with the matching active total and separate idle and unknown durations.
Selecting an interval replaces that summary with its original bounds, assignment and an action to reveal it in context.
Closing the dialog leaves the original date, scroll position and selection alone.

The date buttons compare matching active time with the busiest date in the range.
Their accessible names include the duration.
The ruler uses elapsed time, so repeated hours have distinct positions.
Use arrow keys to move a minute or hold Shift to move a second.
Zoom to 60 or 15 minutes around the selection without enlarging short captures relative to their neighbors.

For example, [find 09:30](../images/find-time.webp) on Monday 9 March in the demo.
The 09:00 to 10:00 window shows five minutes of Terminal, but selecting it still opens the original ten-minute capture.
A blank area can mean there was no match for the filter.
Only show the unknown hatch where the source actually reports unknown coverage.
Heatmaps hatch a bin only when it misses at least one second of coverage other than one-millisecond watcher seams (`hasMissingCoverage`), because shorter gaps are timing between captures.
Tooltips and tables still show the exact Unknown time.

Run `npm run test:e2e -- time-inspection` after building to check the agenda, clock changes, privacy and the return from Day to Reports.
The working Day references include the clock shortcut in place of a second time zone label at laptop widths.
Keep the zone visible in the inspector.

## Optional review queue

Keep the [Day queue](../images/review-queue.webp) and [Week queue](../images/review-queue-week.webp) inside the clock dialog.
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

[Day sessions](../images/day-sessions.webp) and the [Week overview](../images/week-overview.webp) use the same resolved intervals as **Intervals**.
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
  Three or more consecutive sub-second captures share a [quick switches summary](../images/quick-switches.webp).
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

Try the [Day example](../images/quick-switches-day.webp) at `/design/controls?sample=switches` in development.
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
Compare the [desktop card](../images/icon-lookup-notes.webp) and the [dark phone card with a custom accent](../images/icon-lookup-notes-mobile.webp).
Multi-tool Day Sessions (with two or more secondary apps or sites), Quick Switches rows, and grouped `Other` attribution rows across Reports (Breakdown, Treemap, Insights Day Ribbons) and long-range Horizons (`Apps & sites`) consistently show a decorative fanned card-deck stack (`<ToolIconStack>`, `aria-hidden="true"`, up to `5` overlapping `22px` cards with surface cutout rings and an unobstructed `+N` overflow pill); hovering gently fans the deck open (honoring `prefers-reduced-motion`), and disabling `icons.enabled` hides the stack.
Expanded session and Week Overview subitems (`MemberRow`), Find Time agenda rows, Review Queue items, Reports supporting interval tables, Treemap child rows, and Insights tool legends consistently pair `<ToolIcon size="compact" />` (`18px`) with any existing color-coded indicator dot or bar.
Non-active rows consistently use distinct semantic glyphs across Day Sessions, Day Intervals, Find Time, and Review Queue: a steaming coffee cup (`idle`) for Idle, a question circle (`unknown`) for Unknown, eye-off (`hidden`) for Hidden, and pencil (`manual`) for Manual entries, while the Dark theme toggle uses a dedicated crescent `moon` glyph.

**Edited** and **Observed** each show the selected day's active time and its own coverage breakdown.
Never add them together.
A manual entry replaces covered time in Edited only.
Keep idle, hidden, unknown and missing coverage distinct.
An unavailable total is different from an empty day with zero minutes.

In **Edited**, use **Edit** at the top of the Week inspector or next to a [report interval](../images/contextual-edit.webp).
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

## Saved views

Show Saved views next to the active filters and in Organize, without adding a row to an unfiltered first visit.
Use the common dialog and keep the return range and basis when opening a view.
Automatic views require at least ten minutes over two local dates, ranked by duration on the complete Edited partition.
Only persist manual choices and filter IDs, never the underlying timeline.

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

Use the same setup, preview and history in Organize and the AI settings tab.
Show individual creation permissions under assignments and explain the extra naming call before consent.
Keep Suggest only on demand and omit Apply from its preview.
Keep notification preferences in a disclosure in Organize.
Offer desktop alerts and Web Push as alternatives, with neither on by default.
Explain the external service and timing before requesting permission, and show revocation beside the control rather than in a toast.
Keep the enrolled schedule visible and require removal before changing it.
A result link focuses the existing history entry so Undo has one home.
Keep correction matches with the actions that authorize them and show the start date beside the checkbox.
Keep the weekly preview separate from permission to assign future work.
Put first-week setup in Organize only. Separate the disclosure, editable group names and the final local coverage preview.
Keep the manual tools beside the run history on desktop and below it on narrow screens.
Keep the filtered grouping in Reports so people can still open a rule from a report. Show the provider, device and limits beside the confirmation. The header offers Pause while active.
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
