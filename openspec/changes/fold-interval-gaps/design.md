## Context

The server resolves a day into spans, and the window watcher's back-to-back captures leave one-millisecond Unknown spans between them.
The domain calls these watcher seams: the Day strip gives them no keyboard stop and never selects them (`isWatcherSeam`, `stripSpanBounds`).
**Sessions** gives a gap no separator unless its Idle or its Unknown time reaches a second, adding up adjacent pieces of each kind.
**Intervals** renders every span as a row, the strip finds the row it jumps to by its position among the rows, and the batch bar and strip bands treat every span as selectable except seams.
App settings live in owner-only `config.json` behind `/api/v1/settings` (`settings.v1`), with allowlisted keys in `daysplice config`.

## Goals / Non-Goals

**Goals:**

- Show no card for a short Unknown gap without window data, with a limit each person can set and a way to see the gaps.
- Keep the strip, selections, jumps and reveals in step with the rows the list shows.
- Keep every total and every saved edit exactly as it is.

**Non-Goals:**

- Folding short active captures. They are real tool switches and can be assigned, and **Sessions** already groups quick switches.
- Changing **Sessions** separators, which keep their one-second rule. The setting only governs **Intervals** and the strip.
- Folding in the Week grid, where a short gap rarely takes space.

## Decisions

### A saved setting, in whole seconds

The limit is a per-person choice: someone who trusts their watcher may fold gaps of several seconds, someone checking coverage wants them all.
It joins `settings.v1` as `review.foldGapsUnderSeconds`, a whole number from 0 to 60 with a default of 1, so it persists across browsers and the CLI can set it.
60 is the ceiling because a gap of a minute or more is real missing coverage that a person should see.
0 turns folding off.
Demo keeps the setting in memory, like the icon settings.

Alternative: a per-view control like the Focus section's **Window flicker** field.
That resets on every visit, and this is a standing preference about evidence, not an analysis parameter.

### What folds

A span folds when it is Unknown with the reason `missing-window-data`, shorter than the setting, and doesn't continue across midnight.
Unknown with `missing-idle-status` has window captures and its own actions (**Create entry**, **Hide**), so it always keeps its card.
A piece that continues across midnight keeps its card, because the gap it belongs to is longer than the part inside this day.
The midnight flags on a window-data gap come from the not-afk event around it, not from the gap itself, so at midnight they can disagree with the adjacency check `watcherSeams` uses for reports. That only decides whether a piece at midnight shows, so it is acceptable.
The rule checks each span on its own. It resembles the **Sessions** separator rule but isn't the same, since **Sessions** adds up adjacent Idle and Unknown pieces.

### One fold limit drives everything

**DayReview** works out one number for the view, `foldBelowMs`: the setting in milliseconds, or 0 while a person has chosen **Show gaps**.
The domain rule takes it as a parameter, so a single value decides the list, the strip targets, the strip bands, the batch bar's stretch and Shift-click ranges.
**Show gaps** lasts for the visit and starts folded on the next load.

### Fold in the list, keep every span

The list keeps every span and its position, so gestures, Shift-click ranges and the stepped mounting still count spans, and only the rendering skips folded rows.
A folded gap that is the selected interval still renders, so **Find time**'s **Show in timeline** and **Inspect** from **Sessions** land on it.
A gesture's drop marker that would sit on a folded row moves to the next shown row, or to the bottom of the previous one at the end of the day.

### The strip follows the folded rows

While `foldBelowMs` is above 0, **Intervals** gives the strip one row per shown interval, through the same `rows` path **Sessions** uses, with each row keeping its `seam` flag so stops match the unfolded strip.
Folded time then belongs to the row after it, a jump into it lands there, and keyboard stepping never stops on it.
`stripSpanBounds` takes the fold limit and treats a folded gap like a seam, which keeps folded gaps out of strip selections, the strip bands, the batch bar's single-stretch check and the count, in **Sessions** as well as **Intervals**.
Choosing **Fold gaps** drops any folded gaps from the current selection.

### Find the jump's row by span index

Every row carries `data-span-index`, the same index strip targets use, and the strip looks up its row by that attribute.
A row key would need escaping, since keys include app and site names, and positions in the list no longer match positions in the day.

## Risks / Trade-offs

- A folded gap's time moves into the next strip target, so that target's readout can start up to the fold limit earlier. With the default of a second, the minute-precision readout rarely shows it.
- Someone checking raw evidence might miss a gap. The line says how many are folded and how long they are together, one click lists them, and the setting can be 0.
- **Show gaps** on a busy day adds up to a few thousand rows. It clears the saved scroll position and keeps the row at the top of the list in view.
