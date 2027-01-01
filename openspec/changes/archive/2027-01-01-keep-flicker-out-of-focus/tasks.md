## 1. Pass-through visits

- [x] 1.1 Add `passThroughMaxSeconds` (default 1, 0 to 10, 0 turns it off) to the focus settings with normalization.
- [x] 1.2 Absorb linked pass-through groups into the run they interrupt, with domain tests for a flicker between two contexts, a flicker back into the same context, an unassigned flicker, a long chain of short visits, a Distraction category, a same-context tool switch, a watcher seam, the start and end of the range, an idle break, and the threshold turned off.
- [x] 1.3 Show the threshold and a worked example under **Labels, thresholds & examples**.

## 2. Unknown hatching

- [x] 2.1 Record watcher seam time per bin and add a shared helper for missing coverage (seams left out, at least one second of other Unknown time), with tests for seams, millisecond jitter, a bin boundary and a real gap.
- [x] 2.2 Use the helper for the hatch in the focus and category heatmaps and for a day's partial state, keep cell status exact, and pass incomplete ranges to both heatmaps.

## 3. Verification

- [x] 3.1 Check that Observed and Edited totals, Unknown totals and CSV are unchanged, and that MCP focus results follow the same rule as the UI.
- [x] 3.2 Check the Focus section on real captures and record the decisions in `docs/DESIGN.md`.
