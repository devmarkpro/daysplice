## Why

On real captures with nothing organized yet, **When were you focused?** scores close to zero and counts hundreds of distractions a day.
On real captures close to half of a week's intervals can last under a second.
Most are window flicker: focus passes through an app for a fraction of a second while someone moves between two others.
Each flicker counts as a distraction and ends the current run, so a normal day has no deep focus runs at all.

The heatmap has a related problem.
A cell shows the Unknown hatch whenever it holds any Unknown time, and real captures have thousands of one-millisecond watcher seams a week that the continuity logic already bridges.
Almost every cell ends up hatched, which hides the score colours and suggests missing data that isn't there.
Issue #144 collects both.

## What Changes

- Treat flicker shorter than a new pass-through threshold (default 1 second, 0 to 10 seconds, 0 turns it off) as part of the run it interrupts: no distraction, no context change and no broken run.
  This includes sub-second visits to unassigned apps, while a longer chain of short visits and visits to Distraction categories still count.
- Show the threshold with the other thresholds under **Labels, thresholds & examples**, with a worked example.
- Hatch a heatmap cell only when it has at least one second of Unknown time other than watcher seams, in the focus and category heatmaps alike, and use the same rule for a day's partial state.
  Tooltips, tables and totals keep the exact Unknown time.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reports`: pass-through visits in focus analysis and seam-aware Unknown hatching.

## Impact

Domain focus analysis and heatmap binning, plus the Reports threshold editor and heatmap rendering.
Observed and Edited totals, Unknown totals, CSV and saved edits don't change.
Focus scores, distraction counts and deep focus runs change on real captures, which is the point, and MCP focus results change with them because they use the same domain function.
Daily Brief packets include distraction starts, so a saved brief for a day with flicker will show as out of date until it is regenerated.
