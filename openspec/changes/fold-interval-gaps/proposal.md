## Why

**Intervals** gives every gap between two captures its own Unknown card, even when the gap lasts a millisecond.
On a busy real day, 1,874 of 5,119 rows were Unknown cards reading "<1s", worth about two seconds together, and 1,870 of them were the one-millisecond seams the window watcher leaves between back-to-back captures.
On a phone that puts a "No window data" card between almost every pair of real rows.
**Sessions** already leaves gaps like these out, and the Day strip gives seams no keyboard stop, so **Intervals** is the only place that lists them one by one.
How short a gap has to be before it is noise depends on the person, so the limit is a setting.
Issue #163 collects this.

## What Changes

- A new setting, **Fold Unknown gaps shorter than** a whole number of seconds, from 0 to 60, defaults to 1. 0 folds nothing. It lives with the other app settings, so the Settings view, `PATCH /api/v1/settings` and `daysplice config set review.foldGapsUnderSeconds` all change it.
- **Intervals** folds an Unknown interval with no window data that is shorter than the setting, unless it continues across midnight, where it is a piece of a longer gap. Unknown time that has window captures but no idle status keeps its card, because it has captures and actions.
- A line above the rows says how many gaps are folded and how long they are together, with **Show gaps** to list them and **Fold gaps** to fold them again for the rest of the visit.
- Folding changes what the list shows, never the evidence: the Observed, Edited and Unknown totals stay as they are.
- While gaps are folded, the Day strip gives them no target of their own and doesn't select them, a jump into folded time lands on the next shown row, and a selection only ticks rows the list shows.
- Revealing a folded gap from **Find time** or **Inspect** shows that one gap, so the list can still land on it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-workspace`: **Intervals** folds short Unknown gaps, and the Day strip and selections follow the folded list.
- `settings-management`: a setting for how short an Unknown gap has to be before **Intervals** folds it.

## Impact

- The settings contract, its fixture, the settings store, the settings route, the CLI config command and the Settings view gain one field.
- `src/domain/` gains the folding rule and the folded strip rows, tested without rendering.
- `TimelineCardList.tsx`, `DayMap.tsx`, `DayReview.tsx`, `SelectionBatchBar.tsx` and `SessionReview.tsx` follow the folded list.
- `docs/DESIGN.md` and `docs/CLI.md` change.
- The demo days have no sub-second gaps, so the demo and the reference images don't change.
- MCP and the reports don't change.
