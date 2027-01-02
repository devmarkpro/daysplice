## Context

See proposal.md for the motivation.
`DayMap` draws one SVG rectangle per interval, or per session in **Sessions**, from `dayOverview` in `src/domain/reviewOverview.ts`.
Its time labels are buttons laid out as grid columns of their real length, and each covers the strip above it.
A click maps the pointer to a fraction of its slice, finds the row or session at that instant, selects it, scrolls it into view and shows the landing outline.
**Find time** already has a ruler built from a native range input over its bands, with arrow keys and `aria-valuetext`.

## Goals

- Show what is under the pointer before a jump, without covering the strip.
- Make every jump land on a real interval, session or break, and give the keyboard the same targets.
- Work on a phone without hover, and with a touch screen reader.
- Keep the strip's positions, labels, colors and the Observed and Edited totals as they are.

## Alternatives

### A. Quiet labels

Remove the hover fill and put the time and target in the label button's tooltip.
It fixes the grey block with little code, but a tooltip can only describe the label's slice, the keyboard still reaches five or so times and touch gets nothing new.

### B. A scrubber with a readout (chosen)

Treat the strip as one control.
The pointer finds the target under it, a readout names it, and a click jumps to it.
A native range input gives the keyboard and screen readers one stop that steps through the same targets.
It answers the first, second and fourth needs in #145 and keeps the strip's look.

### C. A scrubber with stretch selection

B plus dragging, Shift-click or Shift with the arrow keys to select a stretch, then assigning it or opening it in **Intervals**.
This is the most capable option, but batch selection lives inside `TimelineCardList`, and **Sessions** needs its own answer.
It moves to #156 so B can land first.
#156 can reuse B's targets, but a single-thumb range can't express a selected stretch to assistive technology, so it may need a second control.

The `ui-ux-pro-max` guidance backed B: primary actions on click or tap rather than hover, a non-drag and keyboard path for every pointer action, a visible 2 px focus indicator and focus that sticky UI doesn't cover.
Daybreak keeps decorative light off data marks and reserves hatching for unknown coverage, so the readout uses the plain surface and the strip keeps the Unknown hatch.

## Decisions

### Targets come from the domain

`dayStripTargets` in `src/domain/dayStrip.ts` turns the overview into ordered targets.
In **Intervals** each interval is a target.
In **Sessions** the targets are the rows of the same folded list the view shows, built by `reviewSessions` with the same Work Blocks and bounds, then `foldSessionGaps`: each session and each break separator.
A gap the list folds away without a separator, such as 400 ms of Unknown time, belongs to the row after it, as a jump into it lands there.
Each stretch that no span covers becomes an uncovered target, including the padding before the first and after the last activity, and leads to the first, next or last activity.
Hit testing uses instants instead of fractions, so a boundary never rounds into the previous target.
`describeStripTarget` builds the readout and the `aria-valuetext` from the same target, so what a person sees and what a screen reader hears can't drift.
It names apps, sites, entries, sessions and breaks, project first, and never window titles or URLs.
Times read to the minute, and a time in a repeated hour says which occurrence it is, as the labels do.
Both are pure and tested with explicit dates and time zones, including a fall-back day.

### One control for the pointer and the keyboard

The label buttons become plain text in the same grid columns, so nothing moves.
A transparent native range input covers the strip with `pointer-events: none`, so it only takes keyboard and assistive input.
Its value steps through the keyboard stops: every interval, session and break except one-millisecond watcher seams, and not the uncovered stretches, which a pointer can still reach.
The position is kept as an instant, so it survives a change of filter, basis or scale.
Tab starts on the selected interval, or on the first stop.
Home and End keep their native meaning, Page Up and Page Down move to the first stop at or after the next or previous label and skip a label that wouldn't move, and Enter jumps.
After Enter, focus moves to the landed row as before, and Shift+Tab returns to the same stop.
A **Jump to the chosen time** button follows the input for touch screen readers, which have no Enter key. It stays out of the Tab order, because swiping reaches it and keyboard users press Enter.
The strip handles pointer events itself, because a native range maps the pointer linearly and the targets aren't evenly spaced in time.
It jumps on click, never on pointer down, so a scroll that starts on the sticky strip doesn't jump, and touch never shows a hover readout.

### The readout

The readout is hidden from assistive technology and never takes pointer events.
On wide screens it floats above the strip, over the toolbar, because the toolbar holds no activity, and it disappears when the pointer leaves.
Where the strip sticks to the top of the page, under the same media query, it takes over the strip's label row instead, so it never covers a row the list landed on.
It follows the pointer and stays inside the strip's width, and the keyboard anchors it to the active stop.
Its last line says what happens next, such as "Click to jump", "Press Enter to jump" or "Click to jump to the next activity".
After a tap it shows for 2.5 seconds without that line, because the tap already jumped.
Escape dismisses it without moving the pointer or focus.

### Marks on the strip

A dashed outline marks the target under the pointer or the keyboard, and the existing solid outline still marks the selected interval.
A 1 px cursor line follows a mouse or pen.
Unknown time is drawn with the Unknown hatch at the thin-mark height, sized in screen pixels, while idle and hidden time stay solid thin marks and activity outside the filter stays faded.
The marks only re-render when the data changes, so moving the pointer redraws the overlay and the readout alone.

## Risks

- A day with hundreds of one-minute intervals gives many targets a pixel or two wide. Hit testing is a binary search, and Page Up and Page Down keep the keyboard quick.
- The desktop readout can briefly cover a toolbar control while the pointer rests on the strip. It disappears when the pointer leaves and never takes pointer events.
- How iOS VoiceOver and TalkBack step a range with many values was not checked on a device. The jump button and the arrow keys don't depend on it.
- Tests and docs that used the label buttons change with this, and the working Day references change for the hatched Unknown marks.
