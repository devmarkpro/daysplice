import { useMemo, useState } from "react";
import type { RollupGranularityV1, RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  CUSTOM_REPORTS_MAX_DAYS,
  MAX_LONG_RANGE_DAYS,
  buildCustomViewModel,
  classifyCustomRangeTier,
  computeCustomRangePresets,
  countInclusiveCalendarDays,
  formatDurationMs,
  formatLocalDateLabel,
  formatLocalMonthLabel,
  isValidIsoDate,
  selectAdaptiveRollupGranularity,
  serializeRollupCsv,
  type CustomBucketColumnModel,
  type CustomRangeTier,
  type CustomViewModel,
  type RollupColorBy,
} from "../../domain/index.ts";
import { downloadTextBlobFile } from "../shared/downloadBlob.ts";
import baseStyles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonColorLegend,
  HorizonCoverageBanner,
  HorizonInspectorMetricsAndBreakdowns,
  HorizonPeriodTableSection,
  HorizonPresentationSwitches,
  HorizonStackedBarChart,
  HorizonStackedStrip,
  HorizonSummaryStrip,
  formatCoverageGapLabel,
  formatCoverageStateLabel,
  type StackedBarChartItem,
} from "./HorizonRollupShared.tsx";
import styles from "./CustomHorizonView.module.css";

export type CustomDisplayMode = "visual" | "table";
export type CustomTableTab = RollupGranularityV1;

const GRANULARITY_LABEL: Readonly<Record<RollupGranularityV1, string>> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
};

const TIER_LABEL: Readonly<Record<CustomRangeTier, string>> = {
  short: "Short span (1–35d)",
  medium: "Medium span (36–120d)",
  long: "Long span (121–366d)",
};

function formatBucketTitle(
  bucket: CustomBucketColumnModel,
  reportingTimeZone: string,
): string {
  if (bucket.granularity === "day") {
    return formatLocalDateLabel(bucket.key, reportingTimeZone);
  }
  if (bucket.granularity === "week") {
    return `${bucket.key} (${bucket.startDate} – ${bucket.endDate})`;
  }
  return formatLocalMonthLabel(bucket.key, reportingTimeZone);
}

function formatCompactBucketTick(
  bucket: CustomBucketColumnModel,
  idx: number,
  allBuckets: readonly CustomBucketColumnModel[],
  reportingTimeZone: string,
  crossesYear: boolean,
): string {
  if (bucket.granularity === "day") {
    return bucket.key.slice(5);
  }
  if (bucket.granularity === "week") {
    const prevYear = idx > 0 ? allBuckets[idx - 1]?.key.slice(0, 4) : null;
    const thisYear = bucket.key.slice(0, 4);
    if (crossesYear && (idx === 0 || prevYear !== thisYear)) {
      return bucket.key;
    }
    return bucket.key.slice(5);
  }
  const shortMonth = formatLocalMonthLabel(bucket.key, reportingTimeZone).slice(0, 3);
  return crossesYear ? `${shortMonth} ${bucket.key.slice(2, 4)}` : shortMonth;
}

function isMajorTickIndex(idx: number, total: number, scrollableDense: boolean): boolean {
  if (total <= 6) return true;
  if (total <= 12) return idx % 2 === 0 || idx === total - 1;
  if (scrollableDense) {
    // At --ds-custom-dense-bar-min (14px/bar), spacing major ticks every >= 5 bars yields >= 70px per label.
    const stride = 5;
    return idx === 0 || (idx % stride === 0 && total - 1 - idx >= 3) || idx === total - 1;
  }
  const stride = Math.max(2, Math.ceil(total / 6));
  return idx === 0 || (idx % stride === 0 && total - 1 - idx >= Math.ceil(stride / 2)) || idx === total - 1;
}

function buildCsvCoverageSummary(rollup: RollupSummaryResponseV1): string {
  const c = rollup.coverage;
  const parts: string[] = [
    `${String(c.completeDays)} complete`,
    `${String(c.partialDays)} partial`,
    `${String(c.emptyDays)} empty`,
    `${String(c.missingWatcherDays)} missing-watcher`,
  ];
  if (c.truncated || c.incompleteRangeCount > 0) {
    parts.push(`truncated (${String(c.incompleteRangeCount)} incomplete ranges)`);
  }
  if (c.webIncompleteRangeCount > 0 || c.webIncompleteDays > 0) {
    parts.push(
      `${String(c.webIncompleteDays)} web-incomplete days (${String(c.webIncompleteRangeCount)} web ranges)`,
    );
  }
  return parts.join("; ");
}

export interface CustomRangeControlsPanelProps {
  readonly customStartDate: string;
  readonly customEndDate: string;
  readonly customRangeError: string | null;
  readonly anchorDate: string | null;
  readonly rollup: RollupSummaryResponseV1 | null;
  readonly model: CustomViewModel | null;
  readonly activeGranularity: RollupGranularityV1;
  readonly isManualGranularity: boolean;
  readonly colorBy: RollupColorBy;
  readonly displayMode: CustomDisplayMode;
  readonly onChangeCustomDates: (startDate: string, endDate: string) => void;
  readonly onChangeGranularity: (granularity: RollupGranularityV1) => void;
  readonly onResetGranularity: () => void;
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: CustomDisplayMode) => void;
  readonly onOpenReportsRange?: (startDate: string, endDate: string) => void;
}

export function CustomRangeControlsPanel({
  customStartDate,
  customEndDate,
  customRangeError,
  anchorDate,
  rollup,
  model,
  activeGranularity,
  isManualGranularity,
  colorBy,
  displayMode,
  onChangeCustomDates,
  onChangeGranularity,
  onResetGranularity,
  onChangeColorBy,
  onChangeDisplayMode,
  onOpenReportsRange,
}: CustomRangeControlsPanelProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [csvNotice, setCsvNotice] = useState<{
    readonly rollupRef: RollupSummaryResponseV1;
    readonly granularity: RollupGranularityV1;
    readonly kind: "ok" | "error";
    readonly message: string;
  } | null>(null);

  const effectiveAnchor =
    anchorDate !== null && isValidIsoDate(anchorDate)
      ? anchorDate
      : isValidIsoDate(customEndDate)
        ? customEndDate
        : "2026-03-09";

  const presets = useMemo(
    () => computeCustomRangePresets(effectiveAnchor),
    [effectiveAnchor],
  );

  const canSwapInvertedDates =
    customRangeError !== null &&
    isValidIsoDate(customStartDate) &&
    isValidIsoDate(customEndDate) &&
    customEndDate < customStartDate;

  // Derive preview tier/granularity from valid draft dates so controls stay mounted while loading
  const previewSpan = useMemo(() => {
    if (
      customRangeError !== null ||
      !isValidIsoDate(customStartDate) ||
      !isValidIsoDate(customEndDate) ||
      customEndDate < customStartDate
    ) {
      return null;
    }
    const days = countInclusiveCalendarDays(customStartDate, customEndDate);
    if (days < 1 || days > MAX_LONG_RANGE_DAYS) {
      return null;
    }
    return {
      dayCount: days,
      tier: classifyCustomRangeTier(days),
      recommendedGranularity: selectAdaptiveRollupGranularity(days),
    };
  }, [customRangeError, customStartDate, customEndDate]);

  const effectiveTier = model?.tier ?? previewSpan?.tier ?? null;
  const effectiveRecommended =
    model?.recommendedGranularity ?? previewSpan?.recommendedGranularity ?? activeGranularity;
  const effectiveDayCount = model?.dayCount ?? previewSpan?.dayCount ?? null;
  const controlsReady = rollup !== null && model !== null && customRangeError === null;

  const visibleCsvNotice =
    rollup !== null &&
    csvNotice !== null &&
    csvNotice.rollupRef === rollup &&
    csvNotice.granularity === activeGranularity
      ? csvNotice
      : null;

  function handleExportCsv(): void {
    if (rollup === null || model === null) return;
    try {
      const series = model.seriesByGranularity[activeGranularity];
      const csv = serializeRollupCsv({
        granularity: activeGranularity,
        basis: rollup.basis,
        reportingTimeZone: rollup.reportingTimeZone,
        deviceId: rollup.device.deviceId,
        startDate: rollup.range.startDate,
        endDate: rollup.range.endDate,
        coverageSummary: buildCsvCoverageSummary(rollup),
        filter: rollup.filter,
        categories: rollup.categories,
        projects: rollup.projects,
        buckets: series.buckets,
      });

      if (csv.totalActiveMs !== rollup.totals.filteredActiveMs) {
        setCsvNotice({
          rollupRef: rollup,
          granularity: activeGranularity,
          kind: "error",
          message: "CSV duration did not reconcile with filtered rollup total; export canceled.",
        });
        return;
      }

      downloadTextBlobFile(csv.content, csv.mimeType, csv.filename);

      setCsvNotice({
        rollupRef: rollup,
        granularity: activeGranularity,
        kind: "ok",
        message: `Exported ${String(csv.rowCount)} ${GRANULARITY_LABEL[activeGranularity].toLowerCase()} rollup rows (${formatDurationMs(csv.totalActiveMs)}) as ${csv.filename}. Private window titles, URLs, and notes omitted.`,
      });
    } catch {
      setCsvNotice({
        rollupRef: rollup,
        granularity: activeGranularity,
        kind: "error",
        message: "Unable to export rollup CSV in this browser session.",
      });
    }
  }

  const showReportsButton =
    onOpenReportsRange !== undefined &&
    ((model !== null && (model.canOpenInReports || model.dayCount <= CUSTOM_REPORTS_MAX_DAYS)) ||
      (model === null && effectiveDayCount !== null && effectiveDayCount <= CUSTOM_REPORTS_MAX_DAYS));
  const reportsButtonEnabled = controlsReady && model.canOpenInReports;
  const reportsDisabledTitle =
    model !== null && !model.canOpenInReports && model.reportsUnavailableReason !== null
      ? model.reportsUnavailableReason
      : undefined;

  return (
    <div className={baseStyles.controlsPanel} data-testid="custom-controls-panel">
      <div className={baseStyles.controlsRow}>
        <div className={baseStyles.controlsMetaGroup}>
          <div className={baseStyles.customDateRow} role="group" aria-label="Custom date range">
            <label className={baseStyles.fieldGroup}>
              <span className={baseStyles.fieldLabel}>Start date</span>
              <input
                type="date"
                className={baseStyles.dateInput}
                aria-label="Custom start date"
                value={customStartDate}
                onChange={(event) => onChangeCustomDates(event.target.value, customEndDate)}
              />
            </label>
            <label className={baseStyles.fieldGroup}>
              <span className={baseStyles.fieldLabel}>End date</span>
              <input
                type="date"
                className={baseStyles.dateInput}
                aria-label="Custom end date"
                value={customEndDate}
                onChange={(event) => onChangeCustomDates(customStartDate, event.target.value)}
              />
            </label>
          </div>

          {rollup !== null && model !== null ? (
            <>
              <p className={baseStyles.metaText}>
                {String(rollup.range.dayCount)}{" "}
                {rollup.range.dayCount === 1 ? "day" : "days"} · {rollup.reportingTimeZone}
              </p>
              {model.crossesCalendarYear && (
                <span className={baseStyles.dstChip} data-testid="custom-cross-year-chip">
                  Cross-year span
                </span>
              )}
              {model.containsLeapDay && (
                <span className={baseStyles.dstChip} data-testid="custom-leap-chip">
                  Includes Feb 29 leap day
                </span>
              )}
              {model.dstTransitionDays.length > 0 && (
                <span className={baseStyles.dstChip} data-testid="custom-dst-chip">
                  {String(model.dstTransitionDays.length)} DST{" "}
                  {model.dstTransitionDays.length === 1 ? "day" : "days"} (
                  {model.dstTransitionDays.map((d) => `${String(d.hours)}h`).join(" / ")})
                </span>
              )}
            </>
          ) : effectiveDayCount !== null ? (
            <p className={baseStyles.metaText}>
              {String(effectiveDayCount)} {effectiveDayCount === 1 ? "day" : "days"} selected
            </p>
          ) : null}
        </div>

        <HorizonPresentationSwitches
          labelPrefix="Custom"
          visualLabel="Charts + table"
          colorBy={colorBy}
          displayMode={displayMode}
          onChangeColorBy={onChangeColorBy}
          onChangeDisplayMode={onChangeDisplayMode}
        />
      </div>

      <button type="button" className={`${baseStyles.compactButton} ${styles.optionsToggle}`}
        aria-expanded={optionsOpen} onClick={() => setOptionsOpen(!optionsOpen)}>
        {showReportsButton ? "Presets, granularity, export and Reports" : "Presets, granularity and export"}
      </button>
      <div className={styles.presetRow}>
        <div className={styles.presetGroup} role="group" aria-label="Custom range presets">
          {presets.map((preset) => {
            const isActive =
              customStartDate === preset.startDate && customEndDate === preset.endDate;
            return (
              <button
                key={preset.id}
                type="button"
                className={styles.presetButton}
                aria-pressed={isActive}
                onClick={() => onChangeCustomDates(preset.startDate, preset.endDate)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.adaptiveRow}>
        <div className={baseStyles.controlsMetaGroup}>
          <span className={styles.adaptiveBadge} data-testid="custom-granularity-badge">
            {effectiveTier === null
              ? "Choose a valid 1–366 day range"
              : isManualGranularity
                ? `Manual: ${GRANULARITY_LABEL[activeGranularity]} · Auto recommends ${GRANULARITY_LABEL[effectiveRecommended]}`
                : `Auto: ${GRANULARITY_LABEL[activeGranularity]} · ${TIER_LABEL[effectiveTier]}`}
          </span>
          <div className={baseStyles.modeSwitch} role="group" aria-label="Rollup bucket granularity">
            {(["day", "week", "month"] as const).map((grain) => (
              <button
                key={grain}
                type="button"
                disabled={!controlsReady}
                aria-pressed={activeGranularity === grain}
                onClick={() => onChangeGranularity(grain)}
              >
                {GRANULARITY_LABEL[grain]}
              </button>
            ))}
          </div>
          {isManualGranularity && (
            <button
              type="button"
              className={baseStyles.compactButton}
              disabled={!controlsReady}
              onClick={onResetGranularity}
            >
              Reset to Auto
            </button>
          )}
        </div>

        <div className={styles.actionGroup}>
          <button
            type="button"
            className={baseStyles.compactButton}
            disabled={!controlsReady}
            onClick={handleExportCsv}
          >
            Export CSV
          </button>
          {showReportsButton && (
            <button
              type="button"
              className={baseStyles.compactButton}
              disabled={!reportsButtonEnabled}
              title={reportsDisabledTitle}
              onClick={() => {
                if (rollup !== null && model !== null && model.canOpenInReports) {
                  onOpenReportsRange(rollup.range.startDate, rollup.range.endDate);
                }
              }}
            >
              Open in Reports
            </button>
          )}
        </div>
      </div>

      {model !== null && !model.canOpenInReports && model.dayCount <= CUSTOM_REPORTS_MAX_DAYS && (
        <p className={`${baseStyles.metaText} ${styles.reportsLimit}`} data-testid="custom-reports-limit-note">
          {model.reportsUnavailableReason}
        </p>
      )}

      {customRangeError !== null && (
        <div className={baseStyles.errorBanner} role="alert" data-testid="custom-range-error">
          <span>{customRangeError}</span>
          {canSwapInvertedDates && (
            <button
              type="button"
              className={baseStyles.compactButton}
              onClick={() => onChangeCustomDates(customEndDate, customStartDate)}
            >
              Swap dates
            </button>
          )}
        </div>
      )}

      {visibleCsvNotice !== null && (
        <div
          className={styles.csvNotice}
          role="status"
          data-kind={visibleCsvNotice.kind}
          data-testid="custom-csv-notice"
        >
          <span>{visibleCsvNotice.message}</span>
        </div>
      )}
    </div>
  );
}

export interface CustomHorizonViewProps {
  readonly rollup: RollupSummaryResponseV1;
  readonly model: CustomViewModel;
  readonly activeGranularity: RollupGranularityV1;
  readonly isManualGranularity: boolean;
  readonly colorBy: RollupColorBy;
  readonly displayMode: CustomDisplayMode;
  readonly tableTab: CustomTableTab;
  readonly onChangeTableTab: (tab: CustomTableTab) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
  readonly onOpenQuarter: (quarterKey: string) => void;
}

export function CustomHorizonView({
  rollup,
  model,
  activeGranularity,
  isManualGranularity,
  colorBy,
  displayMode,
  tableTab,
  onChangeTableTab,
  onRetry,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
  onOpenQuarter,
}: CustomHorizonViewProps) {
  const [selectionState, setSelectionState] = useState<{
    readonly scope: string;
    readonly key: string;
  } | null>(null);

  const scope = `custom:${rollup.range.startDate}:${rollup.range.endDate}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}:${activeGranularity}`;
  const activeSeries = model.seriesByGranularity[activeGranularity];

  const defaultBucketKey =
    activeSeries.peakBucket?.key ?? activeSeries.buckets[0]?.key ?? null;
  const selectedBucketKey =
    selectionState !== null &&
    selectionState.scope === scope &&
    activeSeries.buckets.some((b) => b.key === selectionState.key)
      ? selectionState.key
      : defaultBucketKey;

  const selectedBucket: CustomBucketColumnModel | null =
    selectedBucketKey !== null
      ? (activeSeries.buckets.find((b) => b.key === selectedBucketKey) ?? null)
      : null;

  const scrollableDense = activeSeries.buckets.length > 45;
  const suppressMinorLabelsAtAllWidths = activeSeries.buckets.length > 12;

  const chartItems: StackedBarChartItem[] = activeSeries.buckets.map((bucket, idx) => {
    const label = formatBucketTitle(bucket, rollup.reportingTimeZone);
    const topSeg = bucket.dominantSegment;
    const isMajor = isMajorTickIndex(idx, activeSeries.buckets.length, scrollableDense);
    const rawTick = formatCompactBucketTick(
      bucket,
      idx,
      activeSeries.buckets,
      rollup.reportingTimeZone,
      model.crossesCalendarYear,
    );
    return {
      key: bucket.key,
      tickLabel: suppressMinorLabelsAtAllWidths && !isMajor ? "" : rawTick,
      isMajorTick: isMajor,
      filteredActiveMs: bucket.filteredActiveMs,
      hasCoverageGap: bucket.hasCoverageGap,
      segments: bucket.segments,
      testId: `custom-bucket-bar-${bucket.key}`,
      ariaLabel: `${label}: ${
        bucket.filteredActiveMs > 0
          ? `${formatDurationMs(bucket.filteredActiveMs)} active${
              topSeg !== null ? `, top ${topSeg.name}` : ""
            }`
          : "no active time"
      }${bucket.hasCoverageGap ? ", partial or unknown coverage" : ""}`,
    };
  });

  const activeMetaParts: string[] = [];
  if (model.isSingleDay) {
    activeMetaParts.push("Single-day custom slice");
  } else if (activeSeries.averageActiveBucketMs !== null) {
    const unit =
      activeGranularity === "day"
        ? "active day"
        : activeGranularity === "week"
          ? "active week"
          : "active month";
    activeMetaParts.push(`Avg ${formatDurationMs(activeSeries.averageActiveBucketMs)}/${unit}`);
  }
  if (model.longestActiveStreakDays > 1) {
    activeMetaParts.push(`Longest streak ${String(model.longestActiveStreakDays)}d`);
  }
  const extraActiveMeta = activeMetaParts.length > 0 ? activeMetaParts.join(" · ") : null;

  const monthSeries = model.seriesByGranularity.month;
  const showMonthlyOverviewStrip =
    displayMode === "visual" && model.tier !== "short" && monthSeries.buckets.length >= 2;

  return (
    <>
      <HorizonCoverageBanner rollup={rollup} onRetry={onRetry} />
      <HorizonSummaryStrip rollup={rollup} extraActiveMeta={extraActiveMeta} />

      {displayMode === "visual" && (
        <>
          <section
            className={baseStyles.sectionCard}
            aria-label="Adaptive custom range trend"
            data-testid="custom-adaptive-trend-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>
                  {GRANULARITY_LABEL[activeGranularity]} trend (
                  {String(activeSeries.buckets.length)}{" "}
                  {activeGranularity === "day"
                    ? activeSeries.buckets.length === 1
                      ? "day"
                      : "days"
                    : activeGranularity === "week"
                      ? activeSeries.buckets.length === 1
                        ? "week"
                        : "weeks"
                      : activeSeries.buckets.length === 1
                        ? "month"
                        : "months"}
                  )
                </h2>
                <p className={baseStyles.metaText}>
                  {isManualGranularity
                    ? `Manually grouped by ${activeGranularity} (adaptive default for ${String(model.dayCount)} days is ${GRANULARITY_LABEL[model.recommendedGranularity].toLowerCase()}).`
                    : `Automatically adapted to ${GRANULARITY_LABEL[activeGranularity].toLowerCase()} buckets for a ${String(model.dayCount)}-day span.`}{" "}
                  Stacked by {colorBy === "category" ? "category" : "project"}. Use arrow keys to
                  inspect any bucket and drill down.
                </p>
              </div>
              <div className={baseStyles.rhythmPills}>
                {activeSeries.peakBucket !== null && (
                  <span className={baseStyles.rhythmStat}>
                    <span>Peak {activeGranularity}:</span>
                    <strong>
                      {activeSeries.peakBucket.key} (
                      {formatDurationMs(activeSeries.peakBucket.filteredActiveMs)})
                    </strong>
                  </span>
                )}
                <span className={baseStyles.metaText}>
                  Scale: <strong>0m – {formatDurationMs(activeSeries.axis.axisMaxMs)}</strong>
                </span>
              </div>
            </div>

            <HorizonColorLegend
              legend={model.legend}
              colorBy={colorBy}
              showCoverageGapKey={activeSeries.hasCoverageGap}
            />

            <HorizonStackedBarChart
              groupLabel={`${GRANULARITY_LABEL[activeGranularity]} active duration trend`}
              items={chartItems}
              axis={activeSeries.axis}
              selectedKey={selectedBucketKey}
              onSelectKey={(key) => setSelectionState({ scope, key })}
              dense={activeSeries.buckets.length > 16}
              scrollableDense={scrollableDense}
            />

            {selectedBucket !== null && (
              <section
                className={baseStyles.inspectorPanel}
                aria-label="Selected bucket details"
                data-testid="custom-bucket-inspector"
              >
                <div className={baseStyles.inspectorHeader}>
                  <div>
                    <div className={baseStyles.inspectorTitleRow}>
                      <h3 className={baseStyles.inspectorTitle}>
                        {formatBucketTitle(selectedBucket, rollup.reportingTimeZone)}
                      </h3>
                      <span className={baseStyles.basisPill}>
                        {rollup.basis === "edited" ? "Edited" : "Observed"}
                      </span>
                      {selectedBucket.coverageState !== null ? (
                        <span
                          className={baseStyles.statusBadge}
                          data-coverage={selectedBucket.coverageState}
                        >
                          {formatCoverageStateLabel(selectedBucket.coverageState)}
                        </span>
                      ) : (
                        (() => {
                          const gapLabel = formatCoverageGapLabel(selectedBucket);
                          return gapLabel !== null ? (
                            <span className={baseStyles.statusBadge} data-coverage="partial">
                              {gapLabel}
                            </span>
                          ) : null;
                        })()
                      )}
                    </div>
                    <p className={baseStyles.metaText}>
                      {selectedBucket.startDate === selectedBucket.endDate
                        ? selectedBucket.startDate
                        : `${selectedBucket.startDate} – ${selectedBucket.endDate}`}{" "}
                      · {String(selectedBucket.activeDays)} / {String(selectedBucket.dayCount)}{" "}
                      active {selectedBucket.dayCount === 1 ? "day" : "days"} ·{" "}
                      {String(selectedBucket.percent)}% of custom range active time
                    </p>
                  </div>

                  <div className={baseStyles.inspectorActions}>
                    {selectedBucket.granularity === "day" && (
                      <>
                        <button
                          type="button"
                          className={baseStyles.primaryActionButton}
                          onClick={() => onOpenDay(selectedBucket.anchorDayDate)}
                        >
                          Open day in Day view
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenWeek(selectedBucket.anchorDayDate)}
                        >
                          Open week
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenMonth(selectedBucket.anchorMonthKey)}
                        >
                          Open month
                        </button>
                      </>
                    )}
                    {selectedBucket.granularity === "week" && (
                      <>
                        <button
                          type="button"
                          className={baseStyles.primaryActionButton}
                          onClick={() => onOpenWeek(selectedBucket.anchorDayDate)}
                        >
                          Open week in Week view
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenMonth(selectedBucket.anchorMonthKey)}
                        >
                          Open month
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenDay(selectedBucket.anchorDayDate)}
                        >
                          Open start day
                        </button>
                      </>
                    )}
                    {selectedBucket.granularity === "month" && (
                      <>
                        <button
                          type="button"
                          className={baseStyles.primaryActionButton}
                          onClick={() => onOpenMonth(selectedBucket.anchorMonthKey)}
                        >
                          Open month in Month view
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenQuarter(selectedBucket.anchorQuarterKey)}
                        >
                          Open {selectedBucket.anchorQuarterKey}
                        </button>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          onClick={() => onOpenWeek(selectedBucket.anchorDayDate)}
                        >
                          Open first week
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <HorizonInspectorMetricsAndBreakdowns
                  basis={rollup.basis}
                  filteredActiveMs={selectedBucket.filteredActiveMs}
                  idleMs={selectedBucket.idleMs}
                  unknownMs={selectedBucket.unknownMs}
                  manualEntryMs={selectedBucket.manualEntryMs}
                  hiddenMs={selectedBucket.hiddenMs}
                  categorySegments={selectedBucket.categorySegments}
                  projectSegments={selectedBucket.projectSegments}
                />
              </section>
            )}
          </section>

          {showMonthlyOverviewStrip && (
            <section
              className={baseStyles.sectionCard}
              aria-label="Custom range monthly overview"
              data-testid="custom-months-overview"
            >
              <div className={baseStyles.sectionHeader}>
                <div>
                  <h2 className={baseStyles.sectionTitle}>Intersecting calendar months</h2>
                  <p className={baseStyles.metaText}>
                    Clipped monthly totals across {rollup.range.startDate} – {rollup.range.endDate}{" "}
                    with direct Month drill-down.
                  </p>
                </div>
              </div>

              <div className={styles.monthsStripGrid}>
                {monthSeries.buckets.map((month) => {
                  const monthLabel = formatLocalMonthLabel(month.key, rollup.reportingTimeZone);
                  const gapLabel = formatCoverageGapLabel(month);
                  return (
                    <article
                      key={month.key}
                      className={baseStyles.periodCard}
                      data-testid={`custom-month-card-${month.key}`}
                      data-busiest={month.isPeakBucket ? "true" : "false"}
                      data-coverage-gap={month.hasCoverageGap ? "true" : "false"}
                    >
                      <div className={baseStyles.periodCardTop}>
                        <div>
                          <h3 className={baseStyles.periodCardTitle}>{monthLabel}</h3>
                          <p className={baseStyles.metaText}>
                            {month.startDate} – {month.endDate}
                          </p>
                        </div>
                        {gapLabel !== null && (
                          <span className={baseStyles.statusBadge} data-coverage="partial">
                            {gapLabel}
                          </span>
                        )}
                      </div>

                      <div className={baseStyles.periodCardValueRow}>
                        <strong className={styles.monthCardTotal}>
                          {formatDurationMs(month.filteredActiveMs)}
                        </strong>
                        <span className={baseStyles.metaText}>{String(month.percent)}%</span>
                      </div>

                      <HorizonStackedStrip
                        segments={month.segments}
                        intensityRatio={month.intensityRatio}
                      />

                      <div className={baseStyles.periodCardFooter}>
                        <span className={baseStyles.metaText}>
                          {String(month.activeDays)}/{String(month.dayCount)} active days
                        </span>
                        <button
                          type="button"
                          className={baseStyles.compactButton}
                          aria-label={`Open month ${monthLabel}`}
                          onClick={() => onOpenMonth(month.key)}
                        >
                          Open month
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      <HorizonPeriodTableSection
        sectionLabel="Custom range summary table"
        groupAriaLabel="Custom range table grouping"
        tabs={["day", "week", "month"]}
        activeTab={tableTab}
        onChangeTab={onChangeTableTab}
        rollup={rollup}
        onOpenDay={onOpenDay}
        onOpenWeek={onOpenWeek}
        onOpenMonth={onOpenMonth}
      />

      <HorizonBreakdownSection rollup={rollup} scope={scope} />
    </>
  );
}

export function buildCustomRollupModel(
  rollup: RollupSummaryResponseV1,
  colorBy: RollupColorBy,
): CustomViewModel {
  return buildCustomViewModel({
    startDate: rollup.range.startDate,
    endDate: rollup.range.endDate,
    colorBy,
    byDay: rollup.byDay,
    byWeek: rollup.byWeek,
    byMonth: rollup.byMonth,
    categories: rollup.categories,
    projects: rollup.projects,
  });
}
