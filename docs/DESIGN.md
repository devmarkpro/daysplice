# Daysplice design principles

**Time is the main visual element.** A person should see the shape of the day, find a questionable interval and correct it without losing their place. Keep this document and the eventual shared tokens in sync. Review it before changing any screen.

## Visual language

- Begin with an ink background (#191D29), raised slate surfaces (#262C3C), quiet dividers (#41495D), near-white text (#F5F6FA) and secondary text (#B8C0D4). Use apricot (#FFA474) for the primary action and current selection, with dark text on filled actions. Use a distinct outline for selection and a stronger edge (#8995AC) for controls and essential block boundaries. Quiet dividers are decorative. These are starting tokens to verify in the first visual review.
- Use a restrained editorial serif for page and report titles, a system sans for controls and labels, and tabular digits for times. Start at 28/34 for page titles, 20/26 for section titles, 15/22 for body and 13/18 for metadata, in CSS pixels. Bundle any custom fonts locally.
- Build on a 4 px grid. Use 8 px between related controls, 16 px inside panels and 24 px between sections. Prefer alignment and whitespace to nested boxes. Use 8 px corners on panels and 4 px on blocks. Keep shadows for lifted or dragged elements.
- Give each category one stable color across timeline, legend, tooltip, treemap and flow. Start with teal, violet, sky, rose and gold. Always pair color with text, a symbol or a pattern. Keep neutral gray for unassigned, a hatch for unknown and quiet empty space with a label for idle.
- Keep focus scores on a separate blue-to-orange scale with a labeled midpoint. Reserve error styling for actual failures. Never imply good or bad work through a category color.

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
