# Design

## Context

The shell mounts a health check on startup. It already uses CSS Modules and shared properties in `src/client/styles/tokens.css`. The [proposal](proposal.md) adds a place to try those styles on an actual timeline. The synthetic week contains raw watcher events. Reconstructing them belongs to `add-day-review`.

## Goals / Non-Goals

Keep the examples repeatable in development, the built client and CI. Let contributors inspect selection and focus independently. Leave gesture handling, persistence, watcher access and report rendering out of this change.

## Decisions

1. **Open the showcase at `/design`.** Link to it from the shell and document the direct URL. Choose the screen before mounting the health check so opening the showcase works with static assets alone. The existing SPA fallback keeps the URL usable after a reload. A separate component library would add a second build and make it harder to test the shipped CSS.
2. **Use one set of prepared examples.** Base both views on Studio Workstation in `fixtures/synthetic/dense-week.v1.json` for 9 through 15 March 2026 in America/New_York. Keep the display intervals and expected daily totals in one small synthetic example outside the components. Reference source event IDs so a fixture test can catch drift. For example, window 2013 and active status 9204 cover 23:55 to 00:10. Prepare the five and ten minute slices once. This avoids implementing a second interval engine. Use invented category assignments and a long public label. Omit raw window titles.
3. **Keep the time ruler in view.** Start on Monday with a selected block. Place Day, Week, date and category controls together above the timeline. Share selection and filter state between views. The category filter dims unrelated blocks and marks matches with text or a symbol. Keep the full day's Observed total labeled. At narrow widths, wrap controls, put selection details below the ruler and scroll dates inside Week with a fixed time column. Stacking seven separate timelines would make it hard to compare the same hour.
4. **Use the shared styles on real controls.** Reuse the guide's type scale, spacing and motion preference. Extend the palette for labeled categories, unassigned time and hatched unknown periods. Give focus an offset ring distinct from the selection edge. Show both grips with a visible preview label and keep them out of the tab order. Use a labeled legend sample without introducing a chart renderer. A state selector makes loading and failure reproducible without timers or network errors.
5. **Compare six images in one environment.** Capture Day and Week with Monday selected at each guide width, 900 px viewport height and scale factor 1. Use the pinned Playwright container on `linux/amd64` to match CI, including on ARM hosts. Keep the existing Chromium locale, timezone and dark scheme. Wait for fonts and a stable selection. Use the existing Playwright snapshot paths with the view and width in each filename. Run functional checks on every host and pixel comparisons in the pinned environment. System fonts vary across hosts, so native runs should explain where to run the image checks.

## Risks / Trade-offs

- A screenshot can miss a clipped label or an unreachable control. Pair image review with keyboard, accessible name, contrast and overflow checks. Confirm browser zoom manually as well as testing half-width viewports.
- A routine run could create a missing baseline and hide the omission. Disable automatic writes in comparison runs. Generate candidates explicitly, inspect the diffs and record only approved images. Keep the previous set in version control for rollback.
- Six images cover the default views. Exercise the other states with functional tests and include synthetic captures for review when those states change.
