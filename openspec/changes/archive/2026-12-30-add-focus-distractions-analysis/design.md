# Design: Focus, distractions, and context changes (#19)

## 1. User-defined labels, thresholds, lifecycle, and counting specification

### Settings (`FocusMetricSettings`)

| Field | Default | Allowed range / values | Meaning |
| --- | --- | --- | --- |
| `briefSwitchMaxMinutes` | `3` | integer `1..15` | Switches to another context shorter than this duration count as **distractions** (brief switch/detour) rather than sustained context changes. |
| `idleBreakMinMinutes` | `5` | integer `1..60` | An Idle span or silent gap of at least this duration starts a fresh work session; returning after a break is not counted as a transition. |
| `focusRunMinMinutes` | `20` | integer `5..120` | Minimum uninterrupted duration in one qualifying context to count as a **deep focus run**. |
| `contextBasis` | `"category"` | `"category" \| "category-and-project" \| "app-or-site"` | Defines work context. Under `"category"` (default) and `"category-and-project"`, uncategorized intervals stay grouped under `Unassigned` so Daysplice never infers distraction from every raw app switch. Users can explicitly opt into `"app-or-site"` to count every tool switch. |
| `categoryRoles` | `{}` (all `"neutral"`) | `Record<categoryId, "focus" \| "neutral" \| "distraction">` | User-defined role per category (prototype-safe `Map` lookup). `"focus"` narrows Deep focus runs without penalizing Neutral categories; `"distraction"` counts entries as distractions regardless of length. |
| `bandLabels` | `{ low: "Fragmented", mid: "Mixed", high: "Steady focus" }` | non-empty trimmed strings (max 32 chars) | User-defined labels for the blue-to-orange focus scale (`0–39`, `40–69` with centered midpoint `50`, `70–100`). |

### Settings lifecycle, reversal, privacy, and validation

- **Local-only exploration state**: Focus labels, thresholds, and category roles live exclusively in client session state (`ReportsWorkspace` + `ReportUiSnapshot` across Day-view drill-down/return). They perform zero server writes, never mutate SQLite or ActivityWatch evidence, and are unaffected by Timeline Undo.
- **Reversal & validation**: Local input drafts keep raw keystrokes (including multi-word spaces and partial multi-digit numbers) intact while typing; out-of-range or blank values normalize/clamp cleanly on blur (`normalizeFocusMetricSettings`), and `Reset defaults` immediately restores `DEFAULT_FOCUS_METRIC_SETTINGS`.
- **Privacy**: Custom labels remain purely client-side display strings; reports, tooltips, summaries, and the Transitions Inspector never expose raw window titles, full query URLs, or saved entry notes.

### Context run reconstruction & O(N log N) transition state machine

1. Sort `report.intervals` chronologically (`startMs`, then `endMs`) and merge touching slices sharing `contextKey` (stitching midnight-crossing slices seamlessly with 0 false transitions).
2. Precompute continuous-gap edges (`gapMs < idleBreakMs` and zero overlap with Unknown spans or pre-parsed `incompleteRanges`), per-context sorted run indices, and forward barrier indices (`barrierIndexAfter[i]`) in one O(N) pass so return-to-anchor checks take O(log N) via binary search (zero O(N²) rescanning).
3. Walk chronological runs maintaining `anchorRun` (initialized to the first non-distraction run of each continuous session):
   - Session break (`!continuousFromPrev[idx]`): reset `anchorRun`, count nothing.
   - Same context or returning to `anchorRun` (checked **before** the brief-duration check so brief returns like `Dev 30m → Chat 1m → Dev 1m → Chat 1m → Dev 30m` are never double-counted): count nothing.
   - User-labeled distraction category (`curr.role === "distraction"`): emit **`distraction`** (`reason: "distraction-category"`), preserving `anchorRun`.
   - Brief run (`curr.durationMs < briefSwitchMaxMs`): skip if truncated right at `rangeEndMs`; otherwise emit **`distraction`** (`reason: "brief-detour"` if returning to `anchorRun ?? prev` before the next sustained run, else `"brief-switch"`), preserving `anchorRun`.
   - Sustained non-distraction switch (`curr.durationMs >= briefSwitchMaxMs`): emit **`context-change`** (`reason: "sustained-change"`, `fromRun: anchorRun ?? prev`, `toRun: curr`) and promote `anchorRun = curr`.

## 2. Shared bin partitioner, ECharts charts, contrast, and traceable summaries

- **Single shared bin partitioner (`partitionReportRangeIntoTimeBins` in `src/domain/reportPatterns.ts`)**: Both `computeCategoryHeatmap` and `computeFocusAnalysis` consume one pure 15-minute sub-chunk DST partitioner (`23h`, `25h`, and `30m` `Australia/Lord_Howe` transitions), guaranteeing identical day/slot alignment and exact millisecond conservation.
- **Shared heatmap runtime (`src/client/reports/echartsHeatmapShared.ts`)**: `EChartsCategoryHeatmap` and `EChartsFocusHeatmap` share option construction, hidden non-overriding `VisualMapComponent`, Unknown diagonal `decal`, tooltip shell, highlight sync, and narrow-host resize handling.
- **Color separation & contrast**: Focus heatmap uses `--ds-focus-scale-0..100` (blue-to-orange) with high-contrast text-bordered markers and near-white selection borders (`>= 4.5:1`); daily comparison lines use distinct non-ramp sky-blue (`--ds-focus-line-context`, solid/circle) and warm magenta (`--ds-focus-line-distraction`, dashed/diamond) with `smooth: false`, `connectNulls: false`, and `min: 0`.
- **Traceable summaries & active-filter transparency**: Every summary cites only visibly displayed KPI/table numbers and renders a direct `Inspect day` / `Open in Day view` / `View all transitions` control; active project/category filters and uncategorized intervals surface explicit notices.
