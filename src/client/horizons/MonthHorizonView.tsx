import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  MONTH_WEEKDAY_LABELS,
  MONTH_WEEKDAY_SHORT_LABELS,
  buildMonthCalendarModel,
  formatDurationMs,
  formatLocalDateLabel,
  formatShortLocalDateLabel,
  isValidIsoMonthKey,
  type MonthCalendarDayCell,
  type RollupColorBy,
  type StackedRollupSegment,
} from "../../domain/index.ts";
import { getOrganizationToneVar } from "../day-review/organizationColors.ts";
import baseStyles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonCoverageBanner,
  HorizonDailyTable,
  HorizonGroupedPeriodTable,
  HorizonSummaryStrip,
  buildWeeklyTableRows,
  formatCoverageStateLabel,
} from "./HorizonRollupShared.tsx";
import styles from "./MonthHorizonView.module.css";

export type MonthDisplayMode = "visual" | "table";
export type MonthTableTab = "day" | "week";

export interface MonthHorizonViewProps {
  readonly rollup: RollupSummaryResponseV1;
  readonly colorBy: RollupColorBy;
  readonly displayMode: MonthDisplayMode;
  readonly tableTab: MonthTableTab;
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: MonthDisplayMode) => void;
  readonly onChangeTableTab: (tab: MonthTableTab) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
}

function segmentColorVar(segment: StackedRollupSegment): string {
  return segment.isUnassigned ? "var(--ds-category-unassigned)" : getOrganizationToneVar(segment.color);
}

function StackedStrip({
  segments,
  intensityRatio,
}: {
  readonly segments: readonly StackedRollupSegment[];
  readonly intensityRatio: number;
}) {
  const widthPct = segments.length > 0 ? Math.min(100, intensityRatio * 100) : 0;
  return (
    <div className={styles.cellBarTrack} aria-hidden="true">
      {segments.length > 0 && (
        <div className={styles.cellBarFill} style={{ width: `${String(widthPct)}%` }}>
          {segments.map((segment) => (
            <span
              key={segment.key}
              className={styles.stackedSegment}
              style={{
                flexGrow: segment.durationMs,
                backgroundColor: segmentColorVar(segment),
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function InspectorSegmentList({
  title,
  swatchClass,
  segments,
}: {
  readonly title: string;
  readonly swatchClass: string | undefined;
  readonly segments: readonly StackedRollupSegment[];
}) {
  return (
    <div>
      <h4 className={styles.inspectorListTitle}>{title}</h4>
      <ul className={styles.inspectorList}>
        {segments.map((seg) => (
          <li key={seg.key} className={styles.inspectorListItem}>
            <span className={baseStyles.nameCell}>
              <span
                className={swatchClass}
                style={{ backgroundColor: segmentColorVar(seg) }}
                aria-hidden="true"
              />
              <span>{seg.name}</span>
            </span>
            <span>
              {formatDurationMs(seg.durationMs)} ({String(seg.percent)}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function hasDayCoverageGap(day: MonthCalendarDayCell): boolean {
  return (
    day.unknownMs > 0 ||
    day.incomplete ||
    day.coverageState === "partial" ||
    day.coverageState === "missing-watcher"
  );
}

export function MonthHorizonView({
  rollup,
  colorBy,
  displayMode,
  tableTab,
  onChangeColorBy,
  onChangeDisplayMode,
  onChangeTableTab,
  onRetry,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
}: MonthHorizonViewProps) {
  const [selectionState, setSelectionState] = useState<{
    readonly scope: string;
    readonly localDate: string;
  } | null>(null);
  const [monthDraftState, setMonthDraftState] = useState<{
    readonly syncedKey: string;
    readonly value: string;
  } | null>(null);
  const cellRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const monthKey =
    rollup.query.horizon === "month" ? rollup.query.month : rollup.range.startDate.slice(0, 7);
  const monthDraft =
    monthDraftState !== null && monthDraftState.syncedKey === monthKey
      ? monthDraftState.value
      : monthKey;

  function commitMonthDraft(): void {
    const next = monthDraft.trim();
    if (next === monthKey) {
      return;
    }
    if (isValidIsoMonthKey(next)) {
      const nextYear = Number(next.slice(0, 4));
      if (nextYear >= 2 && nextYear <= 9998) {
        onOpenMonth(next);
        return;
      }
    }
    setMonthDraftState(null);
  }

  const scope = `month:${monthKey}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`;

  const model = useMemo(
    () =>
      buildMonthCalendarModel({
        monthKey,
        colorBy,
        byDay: rollup.byDay,
        byWeek: rollup.byWeek,
        categories: rollup.categories,
        projects: rollup.projects,
      }),
    [monthKey, colorBy, rollup.byDay, rollup.byWeek, rollup.categories, rollup.projects],
  );

  const defaultDate = model.peakDay?.localDate ?? model.days[0]?.localDate ?? null;
  const selectedDate =
    selectionState !== null &&
    selectionState.scope === scope &&
    model.days.some((d) => d.localDate === selectionState.localDate)
      ? selectionState.localDate
      : defaultDate;

  const selectedDay: MonthCalendarDayCell | null =
    selectedDate !== null ? (model.days.find((d) => d.localDate === selectedDate) ?? null) : null;

  function selectDate(localDate: string, focusCell = false): void {
    setSelectionState({ scope, localDate });
    if (focusCell) {
      cellRefs.current.get(localDate)?.focus();
    }
  }

  function handleCalendarKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    dayIndex: number,
    weekRowIndex: number,
  ): void {
    const days = model.days;
    if (days.length === 0) return;

    let targetDate: string | null;
    if (event.key === "ArrowRight") {
      targetDate = days[Math.min(days.length - 1, dayIndex + 1)]?.localDate ?? null;
    } else if (event.key === "ArrowLeft") {
      targetDate = days[Math.max(0, dayIndex - 1)]?.localDate ?? null;
    } else if (event.key === "ArrowDown") {
      targetDate = days[Math.min(days.length - 1, dayIndex + 7)]?.localDate ?? null;
    } else if (event.key === "ArrowUp") {
      targetDate = days[Math.max(0, dayIndex - 7)]?.localDate ?? null;
    } else if (event.key === "Home") {
      const row = model.weeks[weekRowIndex];
      const firstInWeek = row?.cells.find((c): c is MonthCalendarDayCell => c.inMonth);
      targetDate = firstInWeek?.localDate ?? null;
    } else if (event.key === "End") {
      const row = model.weeks[weekRowIndex];
      const inWeek = row?.cells.filter((c): c is MonthCalendarDayCell => c.inMonth) ?? [];
      targetDate = inWeek[inWeek.length - 1]?.localDate ?? null;
    } else if (event.key === "PageUp") {
      targetDate = days[0]?.localDate ?? null;
    } else if (event.key === "PageDown") {
      targetDate = days[days.length - 1]?.localDate ?? null;
    } else {
      return;
    }

    if (targetDate !== null) {
      event.preventDefault();
      selectDate(targetDate, true);
    }
  }

  const dayIndexByDate = useMemo(
    () => new Map(model.days.map((day, idx) => [day.localDate, idx])),
    [model.days],
  );

  const peakDay = model.peakDay;
  const busiestWeek = model.busiestWeek;
  const hasPartialOrUnknown = model.days.some(hasDayCoverageGap);
  const averageMeta =
    model.averageActiveDayMs !== null
      ? `Avg ${formatDurationMs(model.averageActiveDayMs)}/active day`
      : null;

  return (
    <>
      <div className={baseStyles.controlsPanel}>
        <div className={baseStyles.controlsRow}>
          <div className={styles.controlsMetaGroup}>
            <p className={baseStyles.metaText}>
              {rollup.range.startDate} to {rollup.range.endDate} · {String(rollup.range.dayCount)}{" "}
              days · {rollup.reportingTimeZone}
            </p>
            <form
              className={styles.monthPickerForm}
              onSubmit={(event) => {
                event.preventDefault();
                commitMonthDraft();
              }}
            >
              <label className={styles.monthPickerLabel}>
                <span>Month</span>
                <input
                  type="month"
                  className={styles.monthPickerInput}
                  aria-label="Jump to month"
                  min="0002-01"
                  max="9998-12"
                  value={monthDraft}
                  onChange={(event) =>
                    setMonthDraftState({ syncedKey: monthKey, value: event.target.value })
                  }
                  onBlur={commitMonthDraft}
                />
              </label>
              <button
                type="submit"
                className={baseStyles.compactButton}
                disabled={monthDraft === monthKey}
              >
                Go
              </button>
            </form>
            {model.dstTransitionDays.map((dst) => (
              <span key={dst.localDate} className={styles.dstChip} data-testid="month-dst-chip">
                {String(dst.hours)}h DST day ({dst.localDate})
              </span>
            ))}
          </div>

          <div className={styles.controlsSwitchGroup}>
            <div className={baseStyles.modeSwitch} role="group" aria-label="Month color key">
              {(["category", "project"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={colorBy === key}
                  onClick={() => onChangeColorBy(key)}
                >
                  {key === "category" ? "Category" : "Project"}
                </button>
              ))}
            </div>

            <div className={baseStyles.modeSwitch} role="group" aria-label="Month display mode">
              <button
                type="button"
                aria-pressed={displayMode === "visual"}
                onClick={() => onChangeDisplayMode("visual")}
              >
                Calendar + trend
              </button>
              <button
                type="button"
                aria-pressed={displayMode === "table"}
                onClick={() => onChangeDisplayMode("table")}
              >
                Table only
              </button>
            </div>
          </div>
        </div>
      </div>

      <HorizonCoverageBanner rollup={rollup} onRetry={onRetry} />
      <HorizonSummaryStrip rollup={rollup} extraActiveMeta={averageMeta} />

      {displayMode === "visual" && (
        <>
          <section
            className={baseStyles.sectionCard}
            aria-label="Monthly calendar"
            data-testid="month-calendar-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>Calendar &amp; weekly totals</h2>
                <p className={baseStyles.metaText}>
                  Monday–Sunday local calendar days paired with clipped weekly subtotals. Use arrow
                  keys to inspect days, then open any day or week.
                </p>
              </div>
              {(peakDay !== null || busiestWeek !== null) && (
                <div className={styles.rhythmPills}>
                  {peakDay !== null && (
                    <button
                      type="button"
                      className={styles.rhythmButton}
                      onClick={() => selectDate(peakDay.localDate, true)}
                    >
                      <span>Peak day:</span>
                      <strong>
                        {formatShortLocalDateLabel(peakDay.localDate, rollup.reportingTimeZone)} (
                        {formatDurationMs(peakDay.filteredActiveMs)})
                      </strong>
                    </button>
                  )}
                  {busiestWeek !== null && (
                    <span className={styles.rhythmStat}>
                      <span>Busiest week:</span>
                      <strong>
                        {busiestWeek.weekKey} ({formatDurationMs(busiestWeek.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div role="grid" aria-label="Monthly activity calendar" className={styles.calendarGridBody}>
              <div role="row" className={styles.calendarHeaderRow}>
                {MONTH_WEEKDAY_LABELS.map((label, idx) => (
                  <div key={label} role="columnheader" className={styles.weekdayHeader}>
                    <span className={styles.weekdayFull}>{label}</span>
                    <span className={styles.weekdayShort} aria-hidden="true">
                      {MONTH_WEEKDAY_SHORT_LABELS[idx]}
                    </span>
                  </div>
                ))}
                <div role="columnheader" className={styles.weekRailHeader}>
                  Week total
                </div>
              </div>

              {model.weeks.map((week, weekIdx) => (
                <div key={week.weekKey} role="row" className={styles.calendarWeekRow}>
                  {week.cells.map((slot) => {
                    if (!slot.inMonth) {
                      return (
                        <div
                          key={slot.slotKey}
                          role="gridcell"
                          aria-disabled="true"
                          className={styles.padCell}
                        />
                      );
                    }
                    const isSelected = slot.localDate === selectedDate;
                    const dayIndex = dayIndexByDate.get(slot.localDate) ?? 0;
                    const dstSuffix =
                      slot.dstHours !== null ? `, ${String(slot.dstHours)}-hour DST day` : "";
                    const unknownSuffix =
                      slot.unknownMs > 0 ? `, ${formatDurationMs(slot.unknownMs)} unknown` : "";
                    const cellAriaLabel = `${formatLocalDateLabel(
                      slot.localDate,
                      rollup.reportingTimeZone,
                    )}, ${
                      slot.filteredActiveMs > 0
                        ? `${formatDurationMs(slot.filteredActiveMs)} active`
                        : "no active time"
                    }, ${formatCoverageStateLabel(slot.coverageState)}${unknownSuffix}${dstSuffix}`;

                    return (
                      <div key={slot.localDate} role="gridcell">
                        <button
                          ref={(node) => {
                            if (node !== null) {
                              cellRefs.current.set(slot.localDate, node);
                            } else {
                              cellRefs.current.delete(slot.localDate);
                            }
                          }}
                          type="button"
                          className={styles.dayCell}
                          data-testid={`month-day-cell-${slot.localDate}`}
                          data-selected={isSelected ? "true" : "false"}
                          data-weekend={slot.isWeekend ? "true" : "false"}
                          data-coverage={slot.coverageState}
                          data-unknown={slot.unknownMs > 0 ? "true" : "false"}
                          aria-pressed={isSelected}
                          aria-label={cellAriaLabel}
                          tabIndex={isSelected ? 0 : -1}
                          onClick={() => selectDate(slot.localDate)}
                          onKeyDown={(event) => handleCalendarKeyDown(event, dayIndex, weekIdx)}
                        >
                          <div className={styles.dayTopRow}>
                            <span className={styles.dayNumber}>{String(slot.dayOfMonth)}</span>
                            <span className={styles.dayBadges}>
                              {slot.dstHours !== null && (
                                <span className={styles.microTag}>{String(slot.dstHours)}h</span>
                              )}
                              {slot.coverageState === "partial" && (
                                <span className={`${styles.microTag} ${styles.microTagPartial}`}>
                                  Partial
                                </span>
                              )}
                              {slot.coverageState === "missing-watcher" && (
                                <span className={`${styles.microTag} ${styles.microTagPartial}`}>
                                  No watcher
                                </span>
                              )}
                              {slot.coverageState === "complete" && slot.unknownMs > 0 && (
                                <span className={styles.microTag}>Unknown</span>
                              )}
                            </span>
                          </div>
                          <span
                            className={`${styles.dayDuration}${
                              slot.filteredActiveMs === 0 ? ` ${styles.dayDurationEmpty}` : ""
                            }`}
                          >
                            {slot.filteredActiveMs > 0
                              ? formatDurationMs(slot.filteredActiveMs)
                              : "—"}
                          </span>
                          <StackedStrip
                            segments={slot.segments}
                            intensityRatio={slot.intensityRatio}
                          />
                        </button>
                      </div>
                    );
                  })}

                  <div role="gridcell" className={styles.weekRailCell}>
                    <div className={styles.weekRailTop}>
                      <span className={styles.weekKeyLabel}>
                        {week.weekKey}
                        <span className={styles.weekSpanInline}>
                          {" "}
                          · {week.clippedStartDate} – {week.clippedEndDate}
                        </span>
                      </span>
                      <span className={styles.weekActiveRatio}>
                        {String(week.activeDays)}/{String(week.dayCount)}d
                      </span>
                    </div>
                    <div className={styles.weekRailValueRow}>
                      <strong className={styles.weekRailDuration}>
                        {formatDurationMs(week.filteredActiveMs)}
                      </strong>
                      <span className={baseStyles.metaText}>{String(week.percent)}%</span>
                    </div>
                    <StackedStrip
                      segments={week.segments}
                      intensityRatio={week.intensityRatio}
                    />
                    <div className={styles.weekRailFooter}>
                      <span className={baseStyles.metaText}>
                        {week.partialDays > 0 ? `${String(week.partialDays)} partial` : ""}
                      </span>
                      <button
                        type="button"
                        className={styles.weekOpenButton}
                        aria-label={`Open week ${week.weekKey} (${week.clippedStartDate} to ${week.clippedEndDate})`}
                        onClick={() => onOpenWeek(week.clippedStartDate)}
                      >
                        Open week
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {selectedDay !== null && (
              <section
                className={styles.dayInspector}
                aria-label="Selected day details"
                data-testid="month-day-inspector"
              >
                <div className={styles.inspectorHeader}>
                  <div className={styles.inspectorTitleGroup}>
                    <div className={styles.inspectorTitleRow}>
                      <h3 className={styles.inspectorTitle}>
                        {formatLocalDateLabel(selectedDay.localDate, rollup.reportingTimeZone)}
                      </h3>
                      <span className={baseStyles.basisPill}>
                        {rollup.basis === "edited" ? "Edited" : "Observed"}
                      </span>
                      <span
                        className={baseStyles.statusBadge}
                        data-coverage={selectedDay.coverageState}
                      >
                        {formatCoverageStateLabel(selectedDay.coverageState)}
                      </span>
                      {selectedDay.dstHours !== null && (
                        <span className={styles.dstChip}>
                          {String(selectedDay.dstHours)}h{" "}
                          {selectedDay.isDstShortDay ? "spring-forward" : "fall-back"} day
                        </span>
                      )}
                    </div>
                    <p className={baseStyles.metaText}>
                      {selectedDay.localDate} · {selectedDay.weekKey} ·{" "}
                      {String(selectedDay.percent)}% of monthly active time
                    </p>
                  </div>
                  <div className={styles.inspectorActions}>
                    <button
                      type="button"
                      className={styles.primaryActionButton}
                      onClick={() => onOpenDay(selectedDay.localDate)}
                    >
                      Open day in Day view
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenWeek(selectedDay.localDate)}
                    >
                      Open week in Week view
                    </button>
                  </div>
                </div>

                <div className={styles.inspectorMetrics}>
                  <div className={styles.inspectorMetric}>
                    <span className={styles.inspectorMetricLabel}>Active</span>
                    <strong className={styles.inspectorMetricValue}>
                      {formatDurationMs(selectedDay.filteredActiveMs)}
                    </strong>
                  </div>
                  <div className={styles.inspectorMetric}>
                    <span className={styles.inspectorMetricLabel}>Idle</span>
                    <strong className={styles.inspectorMetricValue}>
                      {formatDurationMs(selectedDay.idleMs)}
                    </strong>
                  </div>
                  <div className={styles.inspectorMetric}>
                    <span className={styles.inspectorMetricLabel}>Unknown</span>
                    <strong className={styles.inspectorMetricValue}>
                      {formatDurationMs(selectedDay.unknownMs)}
                    </strong>
                  </div>
                  {rollup.basis === "edited" && selectedDay.manualEntryMs > 0 && (
                    <div className={styles.inspectorMetric}>
                      <span className={styles.inspectorMetricLabel}>Manual</span>
                      <strong className={styles.inspectorMetricValue}>
                        {formatDurationMs(selectedDay.manualEntryMs)}
                      </strong>
                    </div>
                  )}
                  {rollup.basis === "edited" && selectedDay.hiddenMs > 0 && (
                    <div className={styles.inspectorMetric}>
                      <span className={styles.inspectorMetricLabel}>Hidden</span>
                      <strong className={styles.inspectorMetricValue}>
                        {formatDurationMs(selectedDay.hiddenMs)}
                      </strong>
                    </div>
                  )}
                </div>

                {selectedDay.filteredActiveMs > 0 && (
                  <div className={styles.inspectorBreakdowns}>
                    <InspectorSegmentList
                      title="Categories"
                      swatchClass={baseStyles.categoryDot}
                      segments={selectedDay.categorySegments}
                    />
                    <InspectorSegmentList
                      title="Projects"
                      swatchClass={baseStyles.projectSquare}
                      segments={selectedDay.projectSegments}
                    />
                  </div>
                )}
              </section>
            )}
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Daily stacked breakdown"
            data-testid="month-daily-trend-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>Daily breakdown trend</h2>
                <p className={baseStyles.metaText}>
                  Each column stacks daily active duration by{" "}
                  {colorBy === "category" ? "category" : "project"}. Select any bar to inspect that
                  day above.
                </p>
              </div>
              <span className={baseStyles.metaText}>
                Scale: <strong>0m – {formatDurationMs(model.dailyAxis.axisMaxMs)}</strong>
              </span>
            </div>

            {model.legend.length > 0 && (
              <div className={styles.trendLegend} aria-label="Trend color legend">
                {model.legend.map((item) => (
                  <span key={item.key} className={styles.legendItem}>
                    <span
                      className={
                        colorBy === "category" ? baseStyles.categoryDot : baseStyles.projectSquare
                      }
                      style={{
                        backgroundColor: item.isUnassigned
                          ? "var(--ds-category-unassigned)"
                          : getOrganizationToneVar(item.color),
                      }}
                      aria-hidden="true"
                    />
                    <span>
                      {item.name} ({formatDurationMs(item.durationMs)})
                    </span>
                  </span>
                ))}
                {hasPartialOrUnknown && (
                  <span className={styles.legendItem}>
                    <span className={styles.legendHatchSwatch} aria-hidden="true" />
                    <span>Partial / unknown coverage</span>
                  </span>
                )}
              </div>
            )}

            <div className={styles.trendChartWrap}>
              <div className={styles.trendYAxis} aria-hidden="true">
                {[...model.dailyAxis.ticksMs].reverse().map((tickMs) => (
                  <span key={tickMs}>{tickMs === 0 ? "0m" : formatDurationMs(tickMs)}</span>
                ))}
              </div>
              <div className={styles.trendPlotArea}>
                <div className={styles.trendGridLines}>
                  <div
                    className={styles.trendBarsGrid}
                    style={{
                      gridTemplateColumns: `repeat(${String(model.days.length)}, minmax(0, 1fr))`,
                    }}
                  >
                    {model.days.map((day) => {
                      const isSelected = day.localDate === selectedDate;
                      const heightPct =
                        day.filteredActiveMs > 0
                          ? Math.min(100, (day.filteredActiveMs / model.dailyAxis.axisMaxMs) * 100)
                          : 0;
                      const topSeg = day.dominantSegment;
                      const barLabel = `${formatShortLocalDateLabel(
                        day.localDate,
                        rollup.reportingTimeZone,
                      )} (${day.localDate}): ${
                        day.filteredActiveMs > 0
                          ? `${formatDurationMs(day.filteredActiveMs)} active${
                              topSeg !== null ? `, top ${topSeg.name}` : ""
                            }`
                          : "no active time"
                      }, ${formatCoverageStateLabel(day.coverageState)}`;

                      return (
                        <button
                          key={day.localDate}
                          type="button"
                          className={styles.trendBarButton}
                          data-testid={`month-trend-bar-${day.localDate}`}
                          data-selected={isSelected ? "true" : "false"}
                          aria-pressed={isSelected}
                          aria-label={barLabel}
                          onClick={() => selectDate(day.localDate)}
                        >
                          {hasDayCoverageGap(day) && (
                            <span className={styles.trendUnknownCap} aria-hidden="true" />
                          )}
                          {day.filteredActiveMs > 0 && (
                            <span
                              className={styles.trendStackColumn}
                              style={{ height: `${String(heightPct)}%` }}
                              aria-hidden="true"
                            >
                              {day.segments.map((seg) => (
                                <span
                                  key={seg.key}
                                  className={styles.trendSegment}
                                  style={{
                                    flexGrow: seg.durationMs,
                                    backgroundColor: segmentColorVar(seg),
                                  }}
                                />
                              ))}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div
                  className={styles.trendXAxis}
                  style={{
                    gridTemplateColumns: `repeat(${String(model.days.length)}, minmax(0, 1fr))`,
                  }}
                  aria-hidden="true"
                >
                  {model.days.map((day, idx) => {
                    const isLastDay = idx === model.days.length - 1;
                    const isMajorTick =
                      day.dayOfMonth === 1 ||
                      day.dayOfMonth % 5 === 0 ||
                      (isLastDay && day.dayOfMonth % 5 >= 3);
                    const isSelected = day.localDate === selectedDate;
                    return (
                      <span
                        key={day.localDate}
                        className={`${styles.trendXTick}${
                          !isMajorTick ? ` ${styles.trendXTickMinor}` : ""
                        }${isSelected ? ` ${styles.trendXTickSelected}` : ""}`}
                      >
                        {String(day.dayOfMonth)}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      <section className={baseStyles.sectionCard} aria-label="Monthly summary table">
        <div className={baseStyles.sectionHeader}>
          <div>
            <h2 className={baseStyles.sectionTitle}>
              {tableTab === "day" ? "Daily totals" : "Weekly totals"}
            </h2>
            <p className={baseStyles.metaText}>
              {tableTab === "day"
                ? "Accessible tabular summary reconciling every local calendar day in this month."
                : "Accessible tabular summary of ISO Monday–Sunday weeks clipped to this month."}
            </p>
          </div>
          <div className={baseStyles.modeSwitch} role="group" aria-label="Monthly table grouping">
            <button
              type="button"
              aria-pressed={tableTab === "day"}
              onClick={() => onChangeTableTab("day")}
            >
              Daily
            </button>
            <button
              type="button"
              aria-pressed={tableTab === "week"}
              onClick={() => onChangeTableTab("week")}
            >
              Weekly
            </button>
          </div>
        </div>

        <div className={baseStyles.tableWrap}>
          {tableTab === "day" ? (
            <HorizonDailyTable
              days={rollup.byDay}
              reportingTimeZone={rollup.reportingTimeZone}
              onOpenDay={onOpenDay}
            />
          ) : (
            <HorizonGroupedPeriodTable
              tableLabel="Weekly rollup summary"
              periodColumnLabel="Week"
              rows={buildWeeklyTableRows(rollup, onOpenWeek)}
            />
          )}
        </div>
      </section>

      <HorizonBreakdownSection rollup={rollup} scope={scope} />
    </>
  );
}
