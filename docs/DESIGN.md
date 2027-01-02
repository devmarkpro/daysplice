# Daysplice design principles

**Time is the main visual element.**
A person should see the shape of the day, find a questionable interval and correct it without losing their place.
Keep this document and the [shared tokens](../src/client/styles/tokens.css) in sync.

This page holds the principles, the Daybreak theme, the shared controls, the working examples and the review checklist.
Per-feature interaction decisions live in [UI feature decisions](engineering/ui-features.md) and [Reports UI decisions](engineering/reports-ui.md).
How to run and update the visual baseline lives in [Testing](engineering/testing.md).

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

## Reference images

Two sets of committed screenshots keep the visual work honest: the six fixed `/design` snapshots and the working Day references in `/demo`.
Changing either is a deliberate act, and the procedure lives in [Testing](engineering/testing.md#update-a-reference-image) so the CI details stay in one place.

Keep ordinary runs read-only for reference images.
Never update a reference to make a failing comparison pass.

## Interaction

1. **Anchor the view.** Keep Today, previous/next, date range and Day/Week near each other. Carry the selected date, filters and scroll position across drill-down and back. Keep the time ruler visible.
2. **Make edits predictable.** Distinguish the move region from both resize handles. Show a ghost at the destination, exact times, duration and conflicts. Escape cancels. Undo restores the previous state. No action may require dragging or hovering.
3. **Keep detail close.** Select a block to inspect its sources, category, rule and changes in place. Collapse private titles by default. Allow an exact date/time edit even for tiny entries.
4. **Respect narrow screens.** Prioritize the day and active selection. Keep the week usable by scrolling dates with fixed time labels. Replace crowded chart labels with a linked, sorted list. Keep filter access and the back action visible.
5. **Handle uncertainty honestly.** Distinguish loading, empty, offline, partial coverage and failed save. Keep edits visible on failure and offer a retry. Honor reduced motion.
   When the local service restarts under an open tab, a sticky notice at the top of the workspace says so and offers **Reload**, because only a page load issues a new session.
   It warns before discarding unsaved entry or settings changes, every failed request inside a dialog gives the same explanation, and polling that needs the session stops.

## Review checklist

- [ ] Check the header and tab at actual size in both themes.
  Switch to a saved accent and confirm you can still distinguish the selected range, keyboard focus, category colors and unknown time.
- [ ] Compare the same synthetic day and week at 1440, 1024 and 390 px widths. Include dense, sparse and missing data, long labels and a midnight crossing.
- [ ] Verify keyboard focus, non-drag editing, screen-reader names, reduced motion and zoom at 200%. Check contrast of normal text at 4.5:1 and critical graphic boundaries at 3:1 or better.
- [ ] Compare dates, totals, colors and selected intervals across views. Check an empty and an offline state.
- [ ] Attach synthetic screenshots to UI changes. Explain intentional visual changes and update shared tokens and this guide together.
