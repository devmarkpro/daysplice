# Design: Report totals, shared filters, drill-down, and ECharts prototype (#17)

## Single source of truth and conservation invariants

- `computeActivityReport` in `src/domain/reports.ts` consumes the exact reconstructed `observed` and `edited` timelines produced by `reconstructObservedTimeline` and `reconstructEditedTimeline`. It never sums Observed and Edited.
- Active time in `Observed` includes only `span.kind === "active"`. Active time in `Edited` includes `span.kind === "active"` and `span.kind === "manual-entry"`.
- Three distinct concepts never merge:
  1. **Unknown** (`span.kind === "unknown"`): unconfirmed or missing-watcher coverage emitted by `reconstructObservedTimeline` (e.g., window events without idle confirmation, `not-afk` without window evidence, or truncated upstream `incompleteRanges`, distinct from completely silent off/sleep gaps); tracked in `totals.unknownMs`, never included in active duration, unassigned, or unattributed buckets.
  2. **Unassigned** (`projectId === null` or `categoryId === null`): confirmed active time missing either a project or a category; tracked in `totals.unassignedAnyMs` (counting spans missing both only once), `totals.unassignedProjectMs`, and `totals.unassignedCategoryMs`, and rendered as `"Unassigned"` (`__unassigned__`) in `byProject` / `byCategory`.
  3. **Unattributed** (`attribution.kind === "unattributed"`): confirmed active time with neither `site` nor `app` (including saved `manual-entry` / correction spans); tracked in `totals.unattributedMs` and rendered explicitly in `byAttribution`.
- **App vs site attribution without double counting**:
  - When an active captured span has a non-empty `site`, its full duration is credited solely to `{ kind: "site", key: "site:<site>", label: site }` with `viaApps` noting the foreground browser app(s). The browser app is NOT credited for that interval.
  - Otherwise, non-empty `app` credits `{ kind: "app", key: "app:<app>", label: app }` (covering non-browser apps and browser private/unmatched/non-web fallback).
  - Active spans with neither `site` nor `app` (including all `manual-entry` spans) credit `{ kind: "unattributed", key: "unattributed", label: "Unattributed" }`.
- **Exact conservation**:
  - `sum(byCategory.durationMs) === totals.filteredActiveMs`
  - `sum(byProject.durationMs) === totals.filteredActiveMs`
  - `sum(byAttribution.durationMs) === totals.filteredActiveMs`
  - `sum(byDay.filteredActiveMs) === totals.filteredActiveMs` (each active span clipped across local midnights in `reportingTimeZone` via `getLocalDayRange`).
- Percentages (`percent`) are rounded integers computed from exact `durationMs / filteredActiveMs`, while `shareRatio` preserves exact pre-rounding ratios for downstream charts and CSV exports.

## Tested maximum range

- `MAX_REPORT_RANGE_DAYS = 14` and `MAX_REPORT_RANGE_MS = 14 * 24 * 60 * 60_000` (336 hours), aligned with `DEFAULT_AW_MAX_RANGE_MS` and `MAX_RULES_PREVIEW_RANGE_MS`.
- Enforced identically in `buildReportRangeQuery` (pure domain), `GET /api/v1/reports/summary` (server returns `400 invalid-request` with clear explanation before contacting ActivityWatch), and `ReportsWorkspace` (client displays inline validation before requesting).
- Tested explicitly across exact 14-day UTC spans, spring-forward 23h DST spans (335h allowed), and fall-back 25h DST spans (337h rejected clearly with 336-hour explanation; 13 calendar days / 313h allowed).

## Apache ECharts prototype findings & rendering architecture

Before building the specialized charts in #18–#21, #17 prototypes Apache ECharts (`echarts/core` with tree-shaken `BarChart`, `GridComponent`, `TooltipComponent`, and `CanvasRenderer`) dynamically code-split via `React.lazy`:

1. **Bundle isolation**: Loading ECharts strictly inside a lazy-loaded client chunk keeps the initial Day/Week bundle free of chart library code and resolves Vite's chunk-size isolation cleanly for reporting views.
2. **Chart density & long labels**: Dense dimensions (>6 rows) collapse the tail into an expandable `Other` group (`Show all` / `Group remaining`), truncate axis labels cleanly while keeping full labels + exact durations + shares in tooltips and the linked table, and stack cleanly on 390px viewports with zero horizontal overflow.
3. **Keyboard navigation & accessible table fallback**: Because `<canvas>` bars cannot receive keyboard focus natively, ECharts is paired with an always-accessible semantic React `<table>` (plus `Chart + table` / `Table only` mode toggle). Focusing or hovering any table row dispatches `highlight` / `downplay` to ECharts, and activating a row (`Enter`, `Space`, or click) or clicking an ECharts bar opens the supporting source intervals. If canvas initialization fails (e.g. headless/jsdom environments), the chart degrades gracefully without breaking the accessible table.
4. **Tokens & reduced motion**: Colors and fonts are read from shared CSS tokens in `src/client/styles/tokens.css`, and `prefers-reduced-motion: reduce` disables chart animations (`animation: false`).

## Drill-down & filter restoration

- Selecting any category, project, attribution item, or day in Reports opens the inline **Supporting intervals** drawer showing chronological filtered intervals (`localDate`, start–end, exact duration, label, project, category — omitting raw window titles, URLs, and notes).
- Clicking **Open in Day view** switches `rangeView` to `"day"`, sets `selectedDate` to the interval's `localDate`, selects that interval (`selectedInterval`), preserves `project` / `category` / `basis` / `device`, and stores a `reportReturnContext` snapshot (`reportPreset`, `customStartDate`, `customEndDate`, `dimension`, `drilldown`).
- Day view displays a prominent **`← Back to report`** banner whenever `reportReturnContext` is active, restoring the exact Reports view, date range, shared filters, active dimension tab, and drill-down selection on return.
