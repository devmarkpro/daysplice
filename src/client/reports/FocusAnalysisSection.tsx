import { lazy, Suspense, useId, useMemo, useState, type CSSProperties } from "react";
import type {
  CategoryV1,
  ProjectV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  type FocusAnalysisModel,
  DEFAULT_FOCUS_METRIC_SETTINGS,
  FOCUS_COUNTING_EXAMPLES,
  formatDurationMs,
  formatLocalDateTimePreview,
  formatShortLocalDateLabel,
  normalizeFocusMetricSettings,
  type FocusBandLabels,
  type FocusCategoryRole,
  type FocusContextBasis,
  type FocusMetricSettings,
  type FocusTraceableSummary,
  type FocusTransitionKind,
  type HeatmapBinMinutes,
} from "../../domain/index.ts";
import { colorVarForCategoryColor } from "./echartsTheme.ts";
import { ReportIntervalsTable } from "./ReportIntervalsTable.tsx";
import { ReportEditButton } from "./ReportEditButton.tsx";
import styles from "./ReportsWorkspace.module.css";

const LazyEChartsFocusHeatmap = lazy(() => import("./EChartsFocusHeatmap.tsx"));
const LazyEChartsDailyFocusLines = lazy(() => import("./EChartsDailyFocusLines.tsx"));

export interface FocusAnalysisSectionProps {
  readonly report: ReportSummaryResponseV1;
  readonly focus: FocusAnalysisModel;
  readonly showChart: boolean;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly binMinutes: HeatmapBinMinutes;
  readonly selectedCellKey: string | null;
  readonly selectedDate: string | null;
  readonly onChangeBinMinutes: (next: HeatmapBinMinutes) => void;
  readonly onChangeSettings: (next: FocusMetricSettings) => void;
  readonly onChangeSelectedCellKey: (cellKey: string | null) => void;
  readonly onChangeSelectedDate: (localDate: string | null) => void;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

type TransitionFilterKind = "all" | FocusTransitionKind;
type NumericThresholdKey = "passThroughMaxSeconds" | "briefSwitchMaxMinutes" | "idleBreakMinMinutes" | "focusRunMinMinutes";
type BandLabelKey = keyof FocusBandLabels;

const THRESHOLD_FIELDS: readonly {
  readonly key: NumericThresholdKey;
  readonly label: string;
  readonly min: number;
  readonly max: number;
}[] = [
  { key: "passThroughMaxSeconds", label: "Window flicker (< sec, 0 = off)", min: 0, max: 10 },
  { key: "briefSwitchMaxMinutes", label: "Brief switch / distraction (< min)", min: 1, max: 15 },
  { key: "idleBreakMinMinutes", label: "Idle break reset (≥ min)", min: 1, max: 60 },
  { key: "focusRunMinMinutes", label: "Deep focus run (≥ min)", min: 5, max: 120 },
];

const BAND_LABEL_FIELDS: readonly {
  readonly key: BandLabelKey;
  readonly label: string;
}[] = [
  { key: "low", label: "Low focus label (0–39)" },
  { key: "mid", label: "Midpoint label (40–69 · 50)" },
  { key: "high", label: "High focus label (70–100)" },
];

const VISIBLE_TRANSITIONS_LIMIT = 8;

export function FocusAnalysisSection({
  report,
  focus,
  showChart,
  projectMap,
  categoryMap,
  binMinutes,
  selectedCellKey,
  selectedDate,
  onChangeBinMinutes,
  onChangeSettings,
  onChangeSelectedCellKey,
  onChangeSelectedDate,
  onOpenIntervalInDayView,
}: FocusAnalysisSectionProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const defsHeadingId = `${baseId}-defs`;
  const linesHeadingId = `${baseId}-lines`;
  const inspectorHeadingId = `${baseId}-inspector`;
  const basisId = `${baseId}-basis`;

  const [showDefinitions, setShowDefinitions] = useState(false);
  const [showTablesInChartMode, setShowTablesInChartMode] = useState(false);
  const [showAllTransitions, setShowAllTransitions] = useState(false);
  const [highlightedCellKey, setHighlightedCellKey] = useState<string | null>(null);
  const [highlightedDate, setHighlightedDate] = useState<string | null>(null);
  const [transitionKindFilter, setTransitionKindFilter] = useState<TransitionFilterKind>("all");

  // Local editing drafts keep partial keystrokes (spaces in multi-word labels or multi-digit numbers)
  // intact until blur or reset, while still committing valid values immediately.
  const [thresholdDrafts, setThresholdDrafts] = useState<Partial<Record<NumericThresholdKey, string>>>({});
  const [bandDrafts, setBandDrafts] = useState<Partial<Record<BandLabelKey, string>>>({});

  const intervalById = useMemo(
    () => new Map(report.intervals.map((item) => [item.id, item])),
    [report.intervals],
  );

  const activeCell = useMemo(() => {
    if (selectedCellKey === null) {
      return null;
    }
    const found = focus.cells.find((cell) => cell.cellKey === selectedCellKey);
    return found !== undefined && found.status !== "empty" ? found : null;
  }, [focus.cells, selectedCellKey]);

  const activeDay = useMemo(() => {
    if (activeCell !== null) {
      return focus.daily.find((day) => day.localDate === activeCell.localDate) ?? null;
    }
    if (selectedDate !== null) {
      return focus.daily.find((day) => day.localDate === selectedDate) ?? null;
    }
    return null;
  }, [activeCell, focus.daily, selectedDate]);

  const scopedTransitions = useMemo(() => {
    let base = focus.transitions;
    if (activeCell !== null) {
      const idSet = new Set(activeCell.transitionIds);
      base = base.filter((tr) => idSet.has(tr.id));
    } else if (activeDay !== null) {
      base = base.filter((tr) => tr.localDate === activeDay.localDate);
    }
    if (transitionKindFilter !== "all") {
      base = base.filter((tr) => tr.kind === transitionKindFilter);
    }
    return base;
  }, [focus.transitions, activeCell, activeDay, transitionKindFilter]);

  const activeCellIntervals = useMemo(() => {
    if (activeCell === null) {
      return [];
    }
    const resolved: ReportSourceIntervalV1[] = [];
    for (const id of activeCell.intervalIds) {
      const interval = intervalById.get(id);
      if (interval !== undefined) {
        resolved.push(interval);
      }
    }
    return resolved;
  }, [activeCell, intervalById]);

  const shouldCapTransitions =
    !showAllTransitions &&
    scopedTransitions.length > VISIBLE_TRANSITIONS_LIMIT;
  const visibleTransitions = shouldCapTransitions
    ? scopedTransitions.slice(0, VISIBLE_TRANSITIONS_LIMIT)
    : scopedTransitions;

  const showAccessibleTables = !showChart || showTablesInChartMode;
  const hasActiveFilter = report.filter.projectId !== null || report.filter.categoryId !== null;

  function patchSettings(patch: Partial<FocusMetricSettings>): void {
    onChangeSettings(
      normalizeFocusMetricSettings({
        ...focus.settings,
        ...patch,
        bandLabels: {
          ...focus.settings.bandLabels,
          ...(patch.bandLabels ?? {}),
        },
        categoryRoles: {
          ...focus.settings.categoryRoles,
          ...(patch.categoryRoles ?? {}),
        },
      }),
    );
  }

  function handleThresholdChange(key: NumericThresholdKey, raw: string, min: number, max: number): void {
    setThresholdDrafts((prev) => ({ ...prev, [key]: raw }));
    if (raw.trim() === "") {
      return;
    }
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= min && parsed <= max) {
      patchSettings({ [key]: parsed });
    }
  }

  function handleThresholdBlur(key: NumericThresholdKey): void {
    const raw = thresholdDrafts[key];
    setThresholdDrafts((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)),
    );
    if (raw !== undefined && raw.trim() !== "") {
      patchSettings({ [key]: Number(raw) });
    }
  }

  function handleBandDraftChange(key: BandLabelKey, raw: string): void {
    setBandDrafts((prev) => ({ ...prev, [key]: raw }));
    if (raw.trim().length > 0) {
      patchSettings({ bandLabels: { ...focus.settings.bandLabels, [key]: raw } });
    }
  }

  function handleBandDraftBlur(key: BandLabelKey): void {
    const raw = bandDrafts[key];
    setBandDrafts((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)),
    );
    if (raw !== undefined) {
      patchSettings({ bandLabels: { ...focus.settings.bandLabels, [key]: raw } });
    }
  }

  function handleResetDefaults(): void {
    setThresholdDrafts({});
    setBandDrafts({});
    onChangeSettings(DEFAULT_FOCUS_METRIC_SETTINGS);
  }

  function handleSelectCell(cellKey: string): void {
    const next = selectedCellKey === cellKey ? null : cellKey;
    onChangeSelectedCellKey(next);
    if (next !== null) {
      const cell = focus.cells.find((c) => c.cellKey === next);
      onChangeSelectedDate(cell?.localDate ?? null);
    }
  }

  function handleSelectDay(localDate: string): void {
    onChangeSelectedCellKey(null);
    onChangeSelectedDate(selectedDate === localDate && activeCell === null ? null : localDate);
  }

  function handleInspectSummary(item: FocusTraceableSummary): void {
    if (item.intervalId !== null) {
      const interval = intervalById.get(item.intervalId);
      if (interval !== undefined) {
        onOpenIntervalInDayView(interval);
        return;
      }
    }
    if (item.localDate !== null) {
      onChangeSelectedCellKey(null);
      onChangeSelectedDate(item.localDate);
      return;
    }
    onChangeSelectedCellKey(null);
    onChangeSelectedDate(null);
  }

  const scopeHeading =
    activeCell !== null
      ? `${formatShortLocalDateLabel(activeCell.localDate, report.reportingTimeZone)} · ${activeCell.rangeLabel} (${String(binMinutes)}m bin)`
      : activeDay !== null
        ? formatShortLocalDateLabel(activeDay.localDate, report.reportingTimeZone)
        : "All days in selected range";

  return (
    <section
      id="focus"
      className={styles.sectionPanel}
      aria-labelledby={headingId}
      data-testid="focus-analysis-section"
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            When were you focused?
          </h2>
          <p className={styles.metaText} data-testid="focus-settings-summary">
            Bin size: {String(binMinutes)} minutes · {report.reportingTimeZone} ·{" "}
            {focus.settings.passThroughMaxSeconds > 0
              ? `Flicker <${String(focus.settings.passThroughMaxSeconds)}s · `
              : "Flicker counted · "}
            Brief switch &lt;
            {String(focus.settings.briefSwitchMaxMinutes)}m · Idle break ≥
            {String(focus.settings.idleBreakMinMinutes)}m · Deep focus ≥
            {String(focus.settings.focusRunMinMinutes)}m
          </p>
        </div>

        <div className={styles.controlsGroup}>
          <div className={styles.modeSwitch} role="group" aria-label="Focus heatmap bin size">
            <button
              type="button"
              aria-pressed={binMinutes === 60}
              onClick={() => onChangeBinMinutes(60)}
            >
              60m bins
            </button>
            <button
              type="button"
              aria-pressed={binMinutes === 30}
              onClick={() => onChangeBinMinutes(30)}
            >
              30m bins
            </button>
          </div>

          <button
            type="button"
            className={styles.secondaryButton}
            aria-expanded={showDefinitions}
            onClick={() => setShowDefinitions((current) => !current)}
          >
            {showDefinitions ? "Hide definitions & examples" : "Labels, thresholds & examples"}
          </button>

          {showChart && (
            <button
              type="button"
              className={styles.secondaryButton}
              aria-expanded={showTablesInChartMode}
              onClick={() => setShowTablesInChartMode((current) => !current)}
            >
              {showTablesInChartMode ? "Hide focus tables" : "Show focus tables"}
            </button>
          )}
        </div>
      </div>

      {hasActiveFilter && (
        <p className={styles.chartFallbackNote} role="status" data-testid="focus-filter-notice">
          Active project or category filter narrows the intervals analyzed here; switches into
          filtered-out work are excluded. Clear filters for full-day transition counts.
        </p>
      )}

      {focus.scoredActiveMs < focus.totalActiveMs && (
        <div className={styles.chartFallbackNote} data-testid="focus-unassigned-notice">
          <strong>{focus.scoredActiveMs ? `${formatDurationMs(focus.scoredActiveMs)} of ${formatDurationMs(focus.totalActiveMs)} active time scored.` : "Not enough context to rate focus."}</strong>{" "}
          {focus.settings.contextBasis !== "app-or-site" ? <>
            Unassigned activity is not a focus category.{" "}
            <button type="button" className={styles.compactButton} onClick={()=>patchSettings({contextBasis:"app-or-site"})}>View by app / site</button>
          </> : "Unattributed entries and brief browser fallbacks are not scored."}
        </div>
      )}

      {showDefinitions && (
        <div
          className={styles.focusDefsPanel}
          role="region"
          aria-labelledby={defsHeadingId}
          data-testid="focus-definitions-panel"
        >
          <div className={styles.sectionHeader}>
            <div>
              <h3 id={defsHeadingId} className={styles.detailHeading}>
                User-defined focus labels, thresholds, and counting examples
              </h3>
              <p className={styles.metaText}>
                Local-only exploration settings (never modifying saved timeline edits or ActivityWatch
                data). Context changes and distractions are counted separately; same-context tool
                switches, idle breaks, and Unknown watcher gaps never count as transitions.
              </p>
            </div>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleResetDefaults}
            >
              Reset defaults
            </button>
          </div>

          <div className={styles.focusControlsGrid}>
            {THRESHOLD_FIELDS.map((field) => {
              const inputId = `${baseId}-${field.key}`;
              const value = thresholdDrafts[field.key] ?? String(focus.settings[field.key]);
              return (
                <div key={field.key} className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor={inputId}>
                    {field.label}
                  </label>
                  <input
                    id={inputId}
                    type="number"
                    min={field.min}
                    max={field.max}
                    className={styles.dateInput}
                    value={value}
                    onChange={(e) =>
                      handleThresholdChange(field.key, e.target.value, field.min, field.max)
                    }
                    onBlur={() => handleThresholdBlur(field.key)}
                  />
                </div>
              );
            })}

            <p className={styles.metaText}>One-millisecond watcher gaps can link adjacent captures, but never count as active time. A bare browser label of up to one second next to its site does not count as a separate task.</p>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor={basisId}>
                Context grouping
              </label>
              <select
                id={basisId}
                className={styles.dateInput}
                value={focus.settings.contextBasis}
                onChange={(e) =>
                  patchSettings({ contextBasis: e.target.value as FocusContextBasis })
                }
              >
                <option value="category">Category (default)</option>
                <option value="category-and-project">Category + Project</option>
                <option value="app-or-site">App / site (tool switches)</option>
              </select>
            </div>

            {BAND_LABEL_FIELDS.map((field) => {
              const inputId = `${baseId}-band-${field.key}`;
              const value = bandDrafts[field.key] ?? focus.settings.bandLabels[field.key];
              return (
                <div key={field.key} className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor={inputId}>
                    {field.label}
                  </label>
                  <input
                    id={inputId}
                    type="text"
                    maxLength={32}
                    className={styles.dateInput}
                    value={value}
                    onChange={(e) => handleBandDraftChange(field.key, e.target.value)}
                    onBlur={() => handleBandDraftBlur(field.key)}
                  />
                </div>
              );
            })}
          </div>

          {report.categories.length > 0 && (
            <div className={styles.focusRoleSection}>
              <h4 className={styles.subHeading}>
                Category role labels (all default to Neutral; Focus narrows Deep focus runs;
                Distraction counts entries as distractions)
              </h4>
              <div className={styles.focusRoleGrid}>
                {report.categories.map((cat) => {
                  const role = focus.settings.categoryRoles[cat.id] ?? "neutral";
                  return (
                    <label key={cat.id} className={styles.focusRoleItem}>
                      <span className={styles.labelCell}>
                        <span
                          className={styles.swatch}
                          style={
                            {
                              "--row-tone": `var(${colorVarForCategoryColor(cat.id, cat.color)})`,
                            } as CSSProperties
                          }
                          aria-hidden="true"
                        />
                        <span>{cat.archivedAt !== null ? `${cat.name} (Archived)` : cat.name}</span>
                      </span>
                      <select
                        aria-label={`Focus role for ${cat.name}`}
                        className={styles.compactSelect}
                        value={role}
                        onChange={(e) =>
                          patchSettings({
                            categoryRoles: {
                              ...focus.settings.categoryRoles,
                              [cat.id]: e.target.value as FocusCategoryRole,
                            },
                          })
                        }
                      >
                        <option value="neutral">Neutral</option>
                        <option value="focus">Focus</option>
                        <option value="distraction">Distraction</option>
                      </select>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className={styles.tableScroll}>
            <table
              className={styles.reportTable}
              aria-label="Focus and interruption counting examples"
              data-testid="focus-counting-examples"
            >
              <thead>
                <tr>
                  <th scope="col">Example</th>
                  <th scope="col">Sequence</th>
                  <th scope="col">Context changes</th>
                  <th scope="col">Distractions</th>
                  <th scope="col">Rule</th>
                </tr>
              </thead>
              <tbody>
                {FOCUS_COUNTING_EXAMPLES.map((ex) => (
                  <tr key={ex.id}>
                    <td>
                      <strong>{ex.title}</strong>
                    </td>
                    <td>{ex.sequence}</td>
                    <td>{String(ex.contextChanges)}</td>
                    <td>{String(ex.distractions)}</td>
                    <td className={styles.metaText}>{ex.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className={styles.focusKpiRow} data-testid="focus-kpi-strip">
        <div className={styles.focusKpiCard}>
          <span className={styles.fieldLabel}>Overall focus score</span>
          <strong className={styles.focusKpiValue} data-testid="focus-overall-score">
            {focus.overallFocusScore !== null ? `${String(focus.overallFocusScore)}/100` : "—"}
          </strong>
          <span className={styles.metaText}>
            {focus.overallBandLabel ?? (focus.totalActiveMs ? "Not scored" : "No confirmed active time")}
          </span>
        </div>
        <div className={styles.focusKpiCard}>
          <span className={styles.fieldLabel}>Context changes</span>
          <strong className={styles.focusKpiValue} data-testid="focus-context-changes-total">
            {focus.totalActiveMs && !focus.scoredActiveMs ? "Not scored" : String(focus.totalContextChanges)}
          </strong>
          <span className={styles.metaText}>
            Sustained switches ≥{String(focus.settings.briefSwitchMaxMinutes)}m
          </span>
        </div>
        <div className={styles.focusKpiCard}>
          <span className={styles.fieldLabel}>Distractions</span>
          <strong className={styles.focusKpiValue} data-testid="focus-distractions-total">
            {focus.totalActiveMs && !focus.scoredActiveMs ? "Not scored" : String(focus.totalDistractions)}
          </strong>
          <span className={styles.metaText}>
            Brief &lt;{String(focus.settings.briefSwitchMaxMinutes)}m or distraction-tagged
          </span>
        </div>
        <div className={styles.focusKpiCard}>
          <span className={styles.fieldLabel}>Deep focus runs</span>
          <strong className={styles.focusKpiValue} data-testid="focus-deep-runs-total">
            {String(focus.deepFocusRuns.length)}
          </strong>
          <span className={styles.metaText}>
            Uninterrupted ≥{String(focus.settings.focusRunMinMinutes)}m
          </span>
        </div>
        <div className={styles.focusKpiCard}>
          <span className={styles.fieldLabel}>Longest run</span>
          <strong className={styles.focusKpiValue} data-testid="focus-longest-run">
            {focus.longestFocusRun !== null
              ? formatDurationMs(focus.longestFocusRun.durationMs)
              : "—"}
          </strong>
          <span className={styles.metaText}>
            {focus.longestFocusRun !== null
              ? focus.longestFocusRun.contextLabel
              : "No uninterrupted run"}
          </span>
        </div>
      </div>

      <ul
        className={styles.traceableSummaryList}
        aria-label="Traceable focus summaries"
        data-testid="focus-traceable-summaries"
      >
        {focus.summaries.map((item) => {
          const canTrace =
            item.intervalId !== null || item.localDate !== null || item.transitionIds.length > 0;
          const traceLabel =
            item.intervalId !== null
              ? "Open in Day view"
              : item.localDate !== null
                ? "Inspect day"
                : "View all transitions";
          return (
            <li key={item.id} className={styles.traceableSummaryItem}>
              <span className={styles.summaryLabelPill}>{item.label}</span>
              <span className={styles.traceableSummaryText}>{item.text}</span>
              {item.intervalId && <ReportEditButton scope={`summary:${item.id}`} interval={intervalById.get(item.intervalId)} />}
              {canTrace && (
                <button
                  type="button"
                  className={styles.compactButton}
                  onClick={() => handleInspectSummary(item)}
                >
                  {traceLabel}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <div
        className={styles.focusScaleRow}
        role="group"
        aria-label="Focus score scale"
        data-testid="focus-scale-legend"
      >
        <div className={styles.focusScaleBarGroup}>
          <div className={styles.focusScaleBar} aria-hidden="true" />
          <div className={styles.focusScaleTicks}>
            <span>0 · {focus.settings.bandLabels.low}</span>
            <span className={styles.focusScaleMidTick}>
              50 · {focus.settings.bandLabels.mid} (midpoint)
            </span>
            <span className={styles.focusScaleEndTick}>100 · {focus.settings.bandLabels.high}</span>
          </div>
        </div>
        <div className={styles.heatmapLegendRow}>
          <span className={styles.heatmapLegendItem}>
            <span className={styles.unknownSwatch} aria-hidden="true" />
            <span>Unknown coverage (not scored)</span>
          </span>
          <span className={styles.heatmapLegendItem}>
            <span className={styles.idleSwatch} aria-hidden="true" />
            <span>Idle</span>
          </span>
        </div>
      </div>

      {focus.populatedCells.length === 0 ? (
        <div className={styles.emptyState} data-testid="focus-empty-state">
          No active, idle, or unknown intervals recorded across this range.
        </div>
      ) : (
        showChart && (
          <Suspense
            fallback={
              <p className={`${styles.loadingChart} ${styles.heatmapCanvasHost}`} role="status">
                Loading focus heatmap…
              </p>
            }
          >
            <LazyEChartsFocusHeatmap
              ariaLabel={`Focus score heatmap in ${String(binMinutes)}-minute bins across ${String(focus.days.length)} days in ${report.reportingTimeZone} on a 0 to 100 blue-to-orange scale.`}
              model={focus}
              highlightedCellKey={highlightedCellKey}
              selectedCellKey={activeCell?.cellKey ?? null}
              onSelectCell={(cell) => handleSelectCell(cell.cellKey)}
            />
          </Suspense>
        )
      )}

      <div className={styles.focusSubSection}>
        <div className={styles.sectionHeader}>
          <div>
            <h3 id={linesHeadingId} className={styles.detailHeading}>
              Daily context changes vs. distractions
            </h3>
            <p className={styles.metaText}>
              Straight non-negative lines. Empty days plot 0; missing-observation days break the
              line instead of bridging across Unknown spans.
            </p>
          </div>
          <div className={styles.heatmapLegendRow}>
            <span className={styles.heatmapLegendItem}>
              <span className={styles.focusLineContextSwatch} aria-hidden="true" />
              <span>Context changes (solid)</span>
            </span>
            <span className={styles.heatmapLegendItem}>
              <span className={styles.focusLineDistractionSwatch} aria-hidden="true" />
              <span>Distractions (dashed)</span>
            </span>
          </div>
        </div>

        {showChart && focus.daily.length > 0 && (
          <Suspense
            fallback={
              <p className={`${styles.loadingChart} ${styles.focusLinesCanvasHost}`} role="status">
                Loading daily comparison lines…
              </p>
            }
          >
            <LazyEChartsDailyFocusLines
              ariaLabel={`Daily comparison lines for context changes and distractions across ${String(focus.daily.length)} days in ${report.reportingTimeZone}.`}
              model={focus}
              highlightedDate={highlightedDate}
              onSelectDate={handleSelectDay}
            />
          </Suspense>
        )}
      </div>

      <div
        className={styles.heatmapDetailBox}
        role="region"
        aria-labelledby={inspectorHeadingId}
        data-testid="focus-transitions-inspector"
      >
        <div className={styles.sectionHeader}>
          <div>
            <h3 id={inspectorHeadingId} className={styles.detailHeading}>
              Transitions behind the counts: {scopeHeading}
            </h3>
            <p className={styles.metaText}>
              {activeCell !== null
                ? `Score ${activeCell.focusScore !== null ? `${String(activeCell.focusScore)}/100 (${activeCell.bandLabel ?? ""})` : "not computed"} · Active ${formatDurationMs(activeCell.activeMs)} · Idle ${formatDurationMs(activeCell.idleMs)} · Unknown ${formatDurationMs(activeCell.unknownMs)}`
                : activeDay !== null
                  ? `Observation: ${activeDay.observationState} · Active ${formatDurationMs(activeDay.activeMs)} · Unknown ${formatDurationMs(activeDay.unknownMs)} · ${String(activeDay.contextChanges)} context changes · ${String(activeDay.distractions)} distractions`
                  : `${String(focus.totalContextChanges)} context changes · ${String(focus.totalDistractions)} distractions across ${String(focus.daily.length)} days`}
            </p>
          </div>

          <div className={styles.controlsGroup}>
            <div className={styles.modeSwitch} role="group" aria-label="Filter counted transitions">
              <button
                type="button"
                aria-pressed={transitionKindFilter === "all"}
                onClick={() => setTransitionKindFilter("all")}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={transitionKindFilter === "context-change"}
                onClick={() => setTransitionKindFilter("context-change")}
              >
                Context changes
              </button>
              <button
                type="button"
                aria-pressed={transitionKindFilter === "distraction"}
                onClick={() => setTransitionKindFilter("distraction")}
              >
                Distractions
              </button>
            </div>

            {(activeCell !== null || activeDay !== null) && (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  onChangeSelectedCellKey(null);
                  onChangeSelectedDate(null);
                }}
              >
                Show all days
              </button>
            )}
          </div>
        </div>

        {scopedTransitions.length === 0 ? (
          <p className={styles.metaText} data-testid="focus-zero-transitions-note">
            {activeDay?.observationState === "missing"
              ? `No transitions counted for ${formatShortLocalDateLabel(activeDay.localDate, report.reportingTimeZone)} because watcher coverage is missing (Unknown ${formatDurationMs(activeDay.unknownMs)}).`
              : "Zero counted transitions match this selection."}
          </p>
        ) : (
          <div className={styles.tableScroll}>
            <table
              className={`${styles.reportTable} ${styles.drilldownTable} ${styles.transitions}`}
              aria-label={`Counted transitions for ${scopeHeading}`}
              data-testid="focus-transitions-table"
            >
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Counted as</th>
                  <th scope="col">From → To</th>
                  <th scope="col">Why counted</th>
                  <th scope="col">Timeline</th>
                </tr>
              </thead>
              <tbody>
                {visibleTransitions.map((tr) => {
                  const targetInterval =
                    intervalById.get(tr.toIntervalId) ?? intervalById.get(tr.fromIntervalId);
                  const atPreview = formatLocalDateTimePreview(
                    tr.at,
                    report.reportingTimeZone,
                    tr.localDate,
                  );
                  return (
                    <tr key={tr.id}>
                      <td>
                        {formatShortLocalDateLabel(tr.localDate, report.reportingTimeZone)} ·{" "}
                        {atPreview}
                      </td>
                      <td>
                        <span
                          className={
                            tr.kind === "distraction"
                              ? styles.distractionTag
                              : styles.contextChangeTag
                          }
                        >
                          {tr.kind === "distraction" ? "Distraction" : "Context change"}
                        </span>
                      </td>
                      <td data-label="From → To">
                        <strong>{tr.fromContextLabel}</strong>{" "}
                        <span className={styles.metaText}>
                          ({formatDurationMs(tr.fromDurationMs)})
                        </span>{" "}
                        → <strong>{tr.toContextLabel}</strong>{" "}
                        <span className={styles.metaText}>
                          ({formatDurationMs(tr.toDurationMs)})
                        </span>
                        {tr.returnedToContextLabel !== null && (
                          <div className={styles.metaText}>
                            ↩ Returned to {tr.returnedToContextLabel}
                          </div>
                        )}
                      </td>
                      <td data-label="Why counted" className={styles.metaText}>{tr.reasonLabel}</td>
                      <td>
                        <ReportEditButton scope="transitions" interval={targetInterval} />
                        {targetInterval !== undefined && (
                          <button
                            type="button"
                            className={styles.compactButton}
                            onClick={() => onOpenIntervalInDayView(targetInterval)}
                          >
                            Open in Day view
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {scopedTransitions.length > VISIBLE_TRANSITIONS_LIMIT && (
            <div>
              <button
                type="button"
                className={styles.secondaryButton}
                aria-expanded={showAllTransitions}
                onClick={() => setShowAllTransitions((current) => !current)}
              >
                {showAllTransitions
                  ? `Show first ${String(VISIBLE_TRANSITIONS_LIMIT)} transitions`
                  : `Show all ${String(scopedTransitions.length)} transitions`}
              </button>
            </div>
          )}

        {activeCell !== null && activeCellIntervals.length > 0 && (
          <div className={styles.focusSubSection}>
            <h4 className={styles.subHeading}>Supporting intervals inside {activeCell.rangeLabel}</h4>
            <ReportIntervalsTable
              pageKey={`focus:${binMinutes}:${activeCell.cellKey}`}
              ariaLabel={`Supporting intervals inside focus bin ${activeCell.rangeLabel}`}
              intervals={activeCellIntervals}
              reportingTimeZone={report.reportingTimeZone}
              projectMap={projectMap}
              categoryMap={categoryMap}
              includeDatePrefix={false}
              onOpenIntervalInDayView={onOpenIntervalInDayView}
            />
          </div>
        )}
      </div>

      {showAccessibleTables && (
        <div className={styles.focusTablesStack}>
          <div className={styles.tableScroll}>
            <table
              className={styles.reportTable}
              aria-label="Accessible daily focus and transition counts table"
              data-testid="focus-daily-table"
            >
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Coverage</th>
                  <th scope="col">Focus score</th>
                  <th scope="col">Context changes</th>
                  <th scope="col">Distractions</th>
                  <th scope="col">Deep runs / Longest</th>
                  <th scope="col">Active / Unknown</th>
                  <th scope="col">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {focus.daily.map((day) => {
                  const isSelected = activeDay?.localDate === day.localDate && activeCell === null;
                  const stateLabel =
                    day.observationState === "missing"
                      ? "Missing observation"
                      : day.observationState === "partial"
                        ? "Partial coverage"
                        : day.observationState === "empty"
                          ? "Empty day"
                          : "Observed";
                  return (
                    <tr
                      key={day.localDate}
                      data-selected={isSelected}
                      onMouseEnter={() => setHighlightedDate(day.localDate)}
                      onMouseLeave={() =>
                        setHighlightedDate((cur) => (cur === day.localDate ? null : cur))
                      }
                    >
                      <td>{formatShortLocalDateLabel(day.localDate, report.reportingTimeZone)}</td>
                      <td className={styles.metaText}>{stateLabel}</td>
                      <td>
                        {day.focusScore !== null && day.bandLabel !== null
                          ? `${String(day.focusScore)}/100 · ${day.bandLabel} · ${formatDurationMs(day.scoredMs)} scored`
                          : "—"}
                      </td>
                      <td>
                        {day.contextChangesPlot === null ? "Not scored" : String(day.contextChanges)}
                      </td>
                      <td>
                        {day.distractionsPlot === null ? "Not scored" : String(day.distractions)}
                      </td>
                      <td className={styles.metaText}>
                        {String(day.deepFocusRunCount)}
                        {day.longestRunMs > 0 ? ` · ${formatDurationMs(day.longestRunMs)}` : ""}
                      </td>
                      <td className={styles.metaText}>
                        {formatDurationMs(day.activeMs)}
                        {day.unknownMs > 0 ? ` · Unknown ${formatDurationMs(day.unknownMs)}` : ""}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles.compactButton}
                          aria-pressed={isSelected}
                          onFocus={() => setHighlightedDate(day.localDate)}
                          onBlur={() =>
                            setHighlightedDate((cur) => (cur === day.localDate ? null : cur))
                          }
                          onClick={() => handleSelectDay(day.localDate)}
                        >
                          {isSelected ? "Clear day" : "Inspect day"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {focus.populatedCells.length > 0 && (
            <div className={styles.tableScroll}>
              <table
                className={styles.reportTable}
                aria-label={`Accessible ${String(binMinutes)}-minute focus heatmap table`}
                data-testid="focus-bins-table"
              >
                <thead>
                  <tr>
                    <th scope="col">Day</th>
                    <th scope="col">Time bin</th>
                    <th scope="col">Focus score</th>
                    <th scope="col">Dominant context</th>
                    <th scope="col">Transitions</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {focus.populatedCells.map((cell) => {
                    const isSelected = activeCell?.cellKey === cell.cellKey;
                    const covParts: string[] = [];
                    if (cell.activeMs > 0) {
                      covParts.push(`Active ${formatDurationMs(cell.activeMs)} · Scored ${formatDurationMs(cell.scoredMs)}`);
                    }
                    if (cell.idleMs > 0) {
                      covParts.push(`Idle ${formatDurationMs(cell.idleMs)}`);
                    }
                    if (cell.unknownMs > 0) {
                      covParts.push(`Unknown ${formatDurationMs(cell.unknownMs)}`);
                    }
                    return (
                      <tr
                        key={cell.cellKey}
                        data-selected={isSelected}
                        onMouseEnter={() => setHighlightedCellKey(cell.cellKey)}
                        onMouseLeave={() =>
                          setHighlightedCellKey((cur) => (cur === cell.cellKey ? null : cur))
                        }
                      >
                        <td>
                          {formatShortLocalDateLabel(cell.localDate, report.reportingTimeZone)}
                        </td>
                        <td>{cell.rangeLabel}</td>
                        <td>
                          {cell.focusScore !== null && cell.bandLabel !== null
                            ? `${String(cell.focusScore)}/100 · ${cell.bandLabel}`
                            : cell.status === "unknown"
                              ? "Unknown (not scored)"
                              : cell.status === "active" ? "Unclassified (not scored)" : "Idle"}
                        </td>
                        <td>
                          {cell.dominantContextLabel !== null
                            ? `${cell.dominantContextLabel} (${String(cell.dominantContextSharePercent)}% of scored)`
                            : "—"}
                        </td>
                        <td>
                          {String(cell.contextChanges)} changes · {String(cell.distractions)}{" "}
                          distractions
                        </td>
                        <td className={styles.metaText}>{covParts.join(" · ")}</td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-pressed={isSelected}
                            onFocus={() => setHighlightedCellKey(cell.cellKey)}
                            onBlur={() =>
                              setHighlightedCellKey((cur) => (cur === cell.cellKey ? null : cur))
                            }
                            onClick={() => handleSelectCell(cell.cellKey)}
                          >
                            {isSelected ? "Hide bin" : "Inspect bin"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
