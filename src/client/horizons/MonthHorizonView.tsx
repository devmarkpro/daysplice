import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { RollupGranularityV1, RollupSummaryResponseV1 } from "../../contracts/index.ts";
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
} from "../../domain/index.ts";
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
  formatCoverageStateLabel,
  parseSafeFourDigitYear,
  type StackedBarChartItem,
} from "./HorizonRollupShared.tsx";
import styles from "./MonthHorizonView.module.css";

export type MonthDisplayMode = "visual" | "table";
export type MonthTableTab = RollupGranularityV1;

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
    if (isValidIsoMonthKey(next) && parseSafeFourDigitYear(next.slice(0, 4)) !== null) {
      onOpenMonth(next);
      return;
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

          <HorizonPresentationSwitches
            labelPrefix="Month"
            visualLabel="Calendar + trend"
            colorBy={colorBy}
            displayMode={displayMode}
            onChangeColorBy={onChangeColorBy}
            onChangeDisplayMode={onChangeDisplayMode}
          />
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
                          <HorizonStackedStrip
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
                    <HorizonStackedStrip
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

                <HorizonInspectorMetricsAndBreakdowns
                  basis={rollup.basis}
                  filteredActiveMs={selectedDay.filteredActiveMs}
                  idleMs={selectedDay.idleMs}
                  unknownMs={selectedDay.unknownMs}
                  manualEntryMs={selectedDay.manualEntryMs}
                  hiddenMs={selectedDay.hiddenMs}
                  categorySegments={selectedDay.categorySegments}
                  projectSegments={selectedDay.projectSegments}
                />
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

            <HorizonColorLegend
              legend={model.legend}
              colorBy={colorBy}
              showCoverageGapKey={hasPartialOrUnknown}
            />

            <HorizonStackedBarChart
              dense
              groupLabel="Daily active duration trend"
              axis={model.dailyAxis}
              selectedKey={selectedDate}
              onSelectKey={(localDate) => selectDate(localDate)}
              items={model.days.map((day, idx): StackedBarChartItem => {
                const isLastDay = idx === model.days.length - 1;
                const topSeg = day.dominantSegment;
                return {
                  key: day.localDate,
                  tickLabel: String(day.dayOfMonth),
                  isMajorTick:
                    day.dayOfMonth === 1 ||
                    day.dayOfMonth % 5 === 0 ||
                    (isLastDay && day.dayOfMonth % 5 >= 3),
                  filteredActiveMs: day.filteredActiveMs,
                  hasCoverageGap: hasDayCoverageGap(day),
                  segments: day.segments,
                  testId: `month-trend-bar-${day.localDate}`,
                  ariaLabel: `${formatShortLocalDateLabel(
                    day.localDate,
                    rollup.reportingTimeZone,
                  )} (${day.localDate}): ${
                    day.filteredActiveMs > 0
                      ? `${formatDurationMs(day.filteredActiveMs)} active${
                          topSeg !== null ? `, top ${topSeg.name}` : ""
                        }`
                      : "no active time"
                  }, ${formatCoverageStateLabel(day.coverageState)}`,
                };
              })}
            />
          </section>
        </>
      )}

      <HorizonPeriodTableSection
        sectionLabel="Monthly summary table"
        groupAriaLabel="Monthly table grouping"
        tabs={["day", "week"]}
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
