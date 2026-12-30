# Daysplice design principles

**Time is the main visual element.** A person should see the shape of the day, find a questionable interval and correct it without losing their place. Keep this document and the shared tokens in sync. Review it before changing any screen.

## Visual language

- Begin with an ink background (#191D29), raised slate surfaces (#262C3C), quiet dividers (#41495D), near-white text (#F5F6FA) and secondary text (#B8C0D4). Use apricot (#FFA474) for the primary action and current selection, with dark text on filled actions. Use a distinct outline for selection and a stronger edge (#8995AC) for controls and essential block boundaries. Quiet dividers are decorative. These are starting tokens to verify in the first visual review.
- Use a restrained editorial serif for page and report titles, a system sans for controls and labels, and tabular digits for times. Start at 28/34 for page titles, 20/26 for section titles, 15/22 for body and 13/18 for metadata, in CSS pixels. Bundle any custom fonts locally.
- Build on a 4 px grid. Use 8 px between related controls, 16 px inside panels and 24 px between sections. Prefer alignment and whitespace to nested boxes. Use 8 px corners on panels and 4 px on blocks. Keep shadows for lifted or dragged elements.
- Give each category one stable color across timeline, legend, tooltip, treemap and flow. Start with teal, violet, sky, rose and gold. Always pair color with text, a symbol or a pattern. Keep neutral gray for unassigned, a hatch for unknown and quiet empty space with a label for idle.
- Keep focus scores on a separate blue-to-orange scale with a labeled midpoint. Reserve error styling for actual failures. Never imply good or bad work through a category color.

## Timeline examples

Use the category tokens in `src/client/styles/tokens.css` for blocks, filters and the chart legend. Development uses teal, Research violet, Code review sky, Meeting rose and Study gold. Unassigned activity uses gray and still counts toward Observed. Keep the text labels visible when filtering. Dim the background of other blocks without reducing text contrast.

An apricot outline and two grips identify selection. A separate near-white ring sits 2 px outside keyboard focus so you can see both on the same block. The grips in the showcase preview the two resize edges. They don't change the interval.

Open `/design` and choose an example in the header. The screens use prepared intervals from Studio Workstation in `fixtures/synthetic/dense-week.v1.json`. The labels and assignments are invented. The Observed total covers the selected date, even in Week. Choose a category in the legend to highlight its blocks. Percentages round independently.

Day shows the start of each interval. Week aligns the same times across dates and keeps the ruler in place when you scroll sideways. The examples expand short blocks to fit their labels and compress empty periods. Read the duration on the block for elapsed time. On phones, selection details sit below the timeline and above the legend.

In the shipped Day Review workspace (`/` and `/demo`), uncategorized observed active cards use the neutral unassigned tokens (`--ds-fill-unassigned` / `--ds-category-unassigned`) so category colors stay reserved for assigned categories, with an apricot border (`--ds-selection`) when expanded. Idle gaps use quiet dashed ink cards, unknown spans use the shared diagonal hatch with expandable disclosures when window evidence exists without idle confirmation, and operational notices use neutral slate with an apricot indicator instead of category colors. Window titles and saved entry notes stay absent from the DOM until a person expands a card, and loading/unavailable states show `—` in the Observed and Edited sidebars so they stay visually distinct from an empty `0m` day.

In the Day View editing experience (#9), the toolbar pairs the `Edited` / `Observed` view toggle with `New entry` (apricot primary) and `Undo`, while the sidebar always renders independent **Edited** (`Observed kept`, `Manual entries`, `Hidden`) and **Observed** (`Confirmed active`, `Idle`, `Unknown`) cards highlighted with an apricot border on the active view without ever summing the two totals. Uncategorized manual and correction cards use `--ds-surface-slate` with a 4 px apricot left bar, a `"Manual"` or `"Correction"` pill (`--ds-accent-apricot` on `--ds-bg-ink`), and keyboard-accessible `Edit`, `Split`, `Merge`, `Restore original`, and `Delete` actions inside the expanded disclosure so category colors remain reserved for Milestone 04. Hidden/moved/resized intervals render as dashed marked gap cards with `Restore` and `Add entry` actions (wrapping onto a full-width action row below `620px`), and the inline `EntryEditorPanel` explains invalid intervals, spring-forward DST gaps, competing-entry conflicts, and incompatible merge metadata before saving while keeping pending drafts intact with a Retry banner when a save fails.

In direct timeline move and resize gestures (#10), editable active and manual cards keep quiet resting edges and reveal showcase-matched apricot top/bottom resize grips (`--ds-grip-height` × `--ds-space-8`) on hover, keyboard focus, expansion, or active drag while keeping the card body (`cursor: grab`) distinct from both edge handles (`cursor: ns-resize`). Active gestures render without layout shift: the source card dims with a dashed border, an absolute chronological destination marker line and pill (`--ds-accent-apricot` or `--ds-status-error` on conflict) marks the landing slot, colliding saved cards receive a `--ds-status-error` highlight, and a lifted floating preview card docks at the opposite viewport edge (`top` or `bottom`) showing snapped times (with short dates when crossing midnight), exact non-rounded duration, and conflict details. Equivalent non-drag controls (`Alt+Arrow`, `Alt+[ ]`, `Alt+- =`, `Enter`/`Escape`, expanded `Quick adjust` buttons, and exact `step="1"` fields) cover every gesture action.

In the Weekly timeline view (#11–#12), a `Day` / `Week` switcher sits directly beside the date controls so Today, step arrows, date picker, and range switcher stay anchored together above a scrollable timeline viewport (`.timelineViewport` and `.weekViewport`) that preserves independent scroll positions across view switches until the selection changes. The seven-day shared grid uses a sticky 60 px left time ruler (`--ds-week-ruler-width`, widening to `--ds-week-ruler-width-dst` on fall-back DST weeks) and sticky Monday–Sunday date headers showing each day's active total (plus an exact duration DST badge on transition days), with repeated fall-back hours rendered on distinct `(earlier)` and `(later)` slots. Overnight continuations use open dashed continuation edges, explicit `← Continued` / `Continues →` markers, and linked apricot selection across both day columns so they stay unmistakably distinct from separate back-to-back midnight entries. Selecting any block opens the in-place Selected Interval Inspector below the grid while keeping private window titles and saved notes out of the DOM until explicitly expanded, and the sidebar displays Selected-Day and Weekly Observed/Edited totals independently without ever summing the two. Editable week blocks support cross-date body moves (preserving exact elapsed duration, highlighting destination column headers with `data-drop-target="true"`, and 2D viewport edge auto-scrolling) and midnight-crossing top/bottom edge resizes, previewing all affected dates, conflicts, and nonexistent/ambiguous DST explanations in a lifted zero-layout-shift floating card before release, paired with equivalent keyboard shortcuts (`Alt+Arrows`, `Alt+[ ]`, `Alt+- =`), inspector `Reschedule` buttons (`Prev day`, `Next day`, time nudges), exact date/time editor handoff, Escape cancellation, and atomic undo.

## Compare and update reference images

The [six PNGs](../e2e/__screenshots__/chromium/showcase.spec.ts/) show Monday 9 March 2026 with Atlas timeline selected in Day and Week. Each capture starts at 1440, 1024 or 390 px wide and 900 px high. It includes the full page with the timeline at its initial scroll position.

1. Run the [Linux reproduction command](../README.md#local-reproduction) from the repository root. It uses the same Chromium build, fonts and CPU architecture as CI. Native runs still check keyboard use, layout, contrast and motion.
2. Inspect the expected, actual and diff images in the [Playwright report](../README.md#failure-artifacts). A normal comparison fails on a missing or changed image and leaves the reference untouched.
3. For an intentional change, use the same Docker command with `npm ci --ignore-scripts && npm run build && npm run test:e2e -- --grep reference --update-snapshots=all` as its final shell command. This replaces all six local PNGs. Check the diff against the previous version and run the original comparison again.
4. Attach the synthetic candidates and any changed example states for review. Explain the decision here and include only approved references with the change.

## Interaction

1. **Anchor the view.** Keep Today, previous/next, date range and Day/Week near each other. Carry the selected date, filters and scroll position across drill-down and back. Keep the time ruler visible.
2. **Make edits predictable.** Distinguish the move region from both resize handles. Show a ghost at the destination, exact times, duration and conflicts. Escape cancels. Undo restores the previous state. No action may require dragging or hovering.
3. **Keep detail close.** Select a block to inspect its sources, category, rule and changes in place. Collapse private titles by default. Allow an exact date/time edit even for tiny entries.
4. **Respect narrow screens.** Prioritize the day and active selection. Keep the week usable by scrolling dates with fixed time labels. Replace crowded chart labels with a linked, sorted list. Keep filter access and the back action visible.
5. **Handle uncertainty honestly.** Distinguish loading, empty, offline, partial coverage and failed save. Keep edits visible on failure and offer a retry. Honor reduced motion.

## Reports

Start with the selected range and total, then a distribution and a weekly pattern. Give dense treemaps and flow diagrams a full-width view. Let people switch views while keeping filters. Each chart needs a question, units, a readable legend, a keyboard-accessible detail view, a table alternative and a route to the underlying intervals.

- Show duration alongside percentages. Compute before rounding. Explain “Other” and allow expansion. For flows, every parent total must reconcile with its children.
- Keep day order, time scale and timezone aligned across heatmaps. Explain the bin size and any mixed-category cell. A tooltip should include its range, category breakdown and coverage.
- Use straight lines or bounded interpolation for counts. Never draw a negative count or bridge missing observations. Only show a written insight that can be traced to the displayed values.
- Channel the reference reports through hierarchy, legibility, color consistency and exploration. Use invented data and original assets in public examples.

## Review checklist

- [ ] Compare the same synthetic day and week at 1440, 1024 and 390 px widths. Include dense, sparse and missing data, long labels and a midnight crossing.
- [ ] Verify keyboard focus, non-drag editing, screen-reader names, reduced motion and zoom at 200%. Check contrast of normal text at 4.5:1 and critical graphic boundaries at 3:1 or better.
- [ ] Compare dates, totals, colors and selected intervals across views. Check an empty and an offline state.
- [ ] Attach synthetic screenshots to UI changes. Explain intentional visual changes and update shared tokens and this guide together.
