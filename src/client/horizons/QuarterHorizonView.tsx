import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  buildQuarterViewModel,
  formatDurationMs,
  formatIsoQuarterKey,
  formatLocalMonthLabel,
  type QuarterWeekColumnModel,
  type RollupColorBy,
} from "../../domain/index.ts";
import baseStyles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonColorLegend,
  HorizonCoverageBanner,
  HorizonDailyTable,
  HorizonGroupedPeriodTable,
  HorizonInspectorMetricsAndBreakdowns,
  HorizonSegmentList,
  HorizonStackedStrip,
  HorizonSummaryStrip,
  buildMonthlyTableRows,
  buildWeeklyTableRows,
  formatCoverageGapLabel,
  segmentColorVar,
} from "./HorizonRollupShared.tsx";
import styles from "./QuarterHorizonView.module.css";

export type QuarterDisplayMode = "visual" | "table";
export type QuarterTableTab = "week" | "month" | "day";

export interface QuarterHorizonViewProps {
  readonly rollup: RollupSummaryResponseV1;
  readonly colorBy: RollupColorBy;
  readonly displayMode: QuarterDisplayMode;
  readonly tableTab: QuarterTableTab;
  readonly onChangeColorBy: (colorBy: RollupColorBy) => void;
  readonly onChangeDisplayMode: (mode: QuarterDisplayMode) => void;
  readonly onChangeTableTab: (tab: QuarterTableTab) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
  readonly onOpenQuarter: (quarterKey: string) => void;
}

function formatSignedDurationDelta(deltaMs: number): string {
  if (deltaMs === 0) return "0m";
  const prefix = deltaMs > 0 ? "+" : "−";
  return `${prefix}${formatDurationMs(Math.abs(deltaMs))}`;
}

export function QuarterHorizonView({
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
  onOpenQuarter,
}: QuarterHorizonViewProps) {
  const [selectionState, setSelectionState] = useState<{
    readonly scope: string;
    readonly weekKey: string;
  } | null>(null);
  const [pickerDraft, setPickerDraft] = useState<{
    readonly syncedKey: string;
    readonly yearText: string;
    readonly quarterNum: 1 | 2 | 3 | 4;
  } | null>(null);
  const weekBarRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const quarterKey =
    rollup.query.horizon === "quarter"
      ? rollup.query.quarter
      : `${rollup.range.startDate.slice(0, 4)}-Q1`;

  const scope = `quarter:${quarterKey}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`;

  const model = useMemo(
    () =>
      buildQuarterViewModel({
        quarterKey,
        colorBy,
        byDay: rollup.byDay,
        byWeek: rollup.byWeek,
        byMonth: rollup.byMonth,
        categories: rollup.categories,
        projects: rollup.projects,
      }),
    [
      quarterKey,
      colorBy,
      rollup.byDay,
      rollup.byWeek,
      rollup.byMonth,
      rollup.categories,
      rollup.projects,
    ],
  );

  const yearDraft =
    pickerDraft !== null && pickerDraft.syncedKey === quarterKey
      ? pickerDraft.yearText
      : String(model.year).padStart(4, "0");
  const quarterNumDraft: 1 | 2 | 3 | 4 =
    pickerDraft !== null && pickerDraft.syncedKey === quarterKey
      ? pickerDraft.quarterNum
      : model.quarter;

  function commitQuarterDraft(): void {
    const trimmed = yearDraft.trim();
    if (!/^\d{4}$/.test(trimmed)) {
      setPickerDraft(null);
      return;
    }
    const parsedYear = Number(trimmed);
    if (parsedYear < 2 || parsedYear > 9998) {
      setPickerDraft(null);
      return;
    }
    const nextKey = formatIsoQuarterKey(parsedYear, quarterNumDraft);
    if (nextKey !== quarterKey) {
      onOpenQuarter(nextKey);
    }
  }

  const defaultWeekKey = model.busiestWeek?.weekKey ?? model.weeks[0]?.weekKey ?? null;
  const selectedWeekKey =
    selectionState !== null &&
    selectionState.scope === scope &&
    model.weeks.some((w) => w.weekKey === selectionState.weekKey)
      ? selectionState.weekKey
      : defaultWeekKey;

  const selectedWeek: QuarterWeekColumnModel | null =
    selectedWeekKey !== null
      ? (model.weeks.find((w) => w.weekKey === selectedWeekKey) ?? null)
      : null;

  function selectWeek(weekKey: string, focusBar = false): void {
    setSelectionState({ scope, weekKey });
    if (focusBar) {
      weekBarRefs.current.get(weekKey)?.focus();
    }
  }

  function handleWeekKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number): void {
    const weeks = model.weeks;
    if (weeks.length === 0) return;

    let targetKey: string | null;
    if (event.key === "ArrowRight") {
      targetKey = weeks[Math.min(weeks.length - 1, idx + 1)]?.weekKey ?? null;
    } else if (event.key === "ArrowLeft") {
      targetKey = weeks[Math.max(0, idx - 1)]?.weekKey ?? null;
    } else if (event.key === "Home") {
      targetKey = weeks[0]?.weekKey ?? null;
    } else if (event.key === "End") {
      targetKey = weeks[weeks.length - 1]?.weekKey ?? null;
    } else {
      return;
    }

    if (targetKey !== null) {
      event.preventDefault();
      selectWeek(targetKey, true);
    }
  }

  const hasCoverageGap = model.weeks.some((w) => w.hasCoverageGap);
  const averageWeekMeta =
    model.averageActiveWeekMs !== null
      ? `Avg ${formatDurationMs(model.averageActiveWeekMs)}/active week`
      : null;
  const busiestMonth = model.busiestMonth;
  const busiestWeek = model.busiestWeek;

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
              className={styles.quarterPickerForm}
              onSubmit={(event) => {
                event.preventDefault();
                commitQuarterDraft();
              }}
            >
              <label className={styles.pickerLabel}>
                <span>Year</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className={styles.yearInput}
                  aria-label="Jump to quarter year"
                  value={yearDraft}
                  onChange={(event) =>
                    setPickerDraft({
                      syncedKey: quarterKey,
                      yearText: event.target.value,
                      quarterNum: quarterNumDraft,
                    })
                  }
                />
              </label>
              <label className={styles.pickerLabel}>
                <span>Quarter</span>
                <select
                  className={styles.quarterSelect}
                  aria-label="Jump to quarter"
                  value={String(quarterNumDraft)}
                  onChange={(event) =>
                    setPickerDraft({
                      syncedKey: quarterKey,
                      yearText: yearDraft,
                      quarterNum: Number(event.target.value) as 1 | 2 | 3 | 4,
                    })
                  }
                >
                  <option value="1">Q1</option>
                  <option value="2">Q2</option>
                  <option value="3">Q3</option>
                  <option value="4">Q4</option>
                </select>
              </label>
              <button type="submit" className={baseStyles.compactButton}>
                Go
              </button>
            </form>
            {model.dstTransitionDays.map((dst) => (
              <span key={dst.localDate} className={baseStyles.dstChip} data-testid="quarter-dst-chip">
                {String(dst.hours)}h DST day ({dst.localDate})
              </span>
            ))}
          </div>

          <div className={styles.controlsSwitchGroup}>
            <div className={baseStyles.modeSwitch} role="group" aria-label="Quarter color key">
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

            <div className={baseStyles.modeSwitch} role="group" aria-label="Quarter display mode">
              <button
                type="button"
                aria-pressed={displayMode === "visual"}
                onClick={() => onChangeDisplayMode("visual")}
              >
                Charts + table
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
      <HorizonSummaryStrip rollup={rollup} extraActiveMeta={averageWeekMeta} />

      {displayMode === "visual" && (
        <>
          <section
            className={baseStyles.sectionCard}
            aria-label="Three-month comparison"
            data-testid="quarter-months-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>3-month comparison</h2>
                <p className={baseStyles.metaText}>
                  Side-by-side totals, month-over-month change, and leading{" "}
                  {colorBy === "category" ? "categories" : "projects"} across the quarter.
                </p>
              </div>
              {(busiestMonth !== null || busiestWeek !== null) && (
                <div className={styles.rhythmPills}>
                  {busiestMonth !== null && (
                    <span className={styles.rhythmStat}>
                      <span>Busiest month:</span>
                      <strong>
                        {formatLocalMonthLabel(busiestMonth.monthKey, rollup.reportingTimeZone)} (
                        {formatDurationMs(busiestMonth.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                  {busiestWeek !== null && (
                    <span className={styles.rhythmStat}>
                      <span>Peak week:</span>
                      <strong>
                        {busiestWeek.weekKey} ({formatDurationMs(busiestWeek.filteredActiveMs)})
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className={styles.monthColumnsGrid}>
              {model.months.map((month) => {
                const monthLabel = formatLocalMonthLabel(month.monthKey, rollup.reportingTimeZone);
                const momText =
                  month.deltaFromPrevMonthMs === null
                    ? null
                    : `${formatSignedDurationDelta(month.deltaFromPrevMonthMs)}${
                        month.deltaFromPrevMonthPercent !== null
                          ? ` (${month.deltaFromPrevMonthPercent > 0 ? "+" : ""}${String(
                              month.deltaFromPrevMonthPercent,
                            )}%)`
                          : ""
                      } vs prev`;

                return (
                  <article
                    key={month.monthKey}
                    className={styles.monthCard}
                    data-testid={`quarter-month-card-${month.monthKey}`}
                    data-busiest={month.isBusiestMonth ? "true" : "false"}
                    data-coverage-gap={month.hasCoverageGap ? "true" : "false"}
                  >
                    <div className={styles.monthCardTop}>
                      <div>
                        <h3 className={styles.monthCardTitle}>{monthLabel}</h3>
                        <p className={baseStyles.metaText}>
                          {month.clippedStartDate} – {month.clippedEndDate}
                        </p>
                      </div>
                      {(() => {
                        const gapLabel = formatCoverageGapLabel(month);
                        return gapLabel !== null ? (
                          <span className={baseStyles.statusBadge} data-coverage="partial">
                            {gapLabel}
                          </span>
                        ) : null;
                      })()}
                    </div>

                    <div className={styles.monthCardValueRow}>
                      <strong className={styles.monthCardTotal}>
                        {formatDurationMs(month.filteredActiveMs)}
                      </strong>
                      <span className={baseStyles.metaText}>
                        {String(month.percent)}% of quarter
                      </span>
                    </div>

                    {momText !== null && <span className={styles.deltaChip}>{momText}</span>}

                    <HorizonStackedStrip
                      segments={month.segments}
                      intensityRatio={month.intensityRatio}
                    />

                    {month.segments.length > 0 ? (
                      <HorizonSegmentList kind={colorBy} segments={month.segments} maxItems={3} />
                    ) : (
                      <p className={baseStyles.metaText}>No matching active time in this month.</p>
                    )}

                    <div className={styles.monthCardFooter}>
                      <span className={baseStyles.metaText}>
                        {String(month.activeDays)} / {String(month.dayCount)} active days
                      </span>
                      <button
                        type="button"
                        className={baseStyles.compactButton}
                        aria-label={`Open month ${monthLabel}`}
                        onClick={() => onOpenMonth(month.monthKey)}
                      >
                        Open month
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Weekly momentum trend"
            data-testid="quarter-weekly-trend-section"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>Weekly momentum</h2>
                <p className={baseStyles.metaText}>
                  Each column stacks clipped ISO weekly active duration by{" "}
                  {colorBy === "category" ? "category" : "project"}. Use arrow keys to inspect any
                  week and drill down.
                </p>
              </div>
              <span className={baseStyles.metaText}>
                Scale: <strong>0m – {formatDurationMs(model.weeklyAxis.axisMaxMs)}</strong>
              </span>
            </div>

            <HorizonColorLegend
              legend={model.legend}
              colorBy={colorBy}
              showCoverageGapKey={hasCoverageGap}
            />

            <div className={styles.trendChartWrap}>
              <div className={styles.trendYAxis} aria-hidden="true">
                {[...model.weeklyAxis.ticksMs].reverse().map((tickMs) => (
                  <span key={tickMs}>{tickMs === 0 ? "0m" : formatDurationMs(tickMs)}</span>
                ))}
              </div>
              <div className={styles.trendPlotArea}>
                <div className={styles.trendGridLines}>
                  <div
                    className={styles.trendBarsGrid}
                    style={{
                      gridTemplateColumns: `repeat(${String(model.weeks.length)}, minmax(0, 1fr))`,
                    }}
                  >
                    {model.weeks.map((week, idx) => {
                      const isSelected = week.weekKey === selectedWeekKey;
                      const heightPct =
                        week.filteredActiveMs > 0
                          ? Math.min(100, (week.filteredActiveMs / model.weeklyAxis.axisMaxMs) * 100)
                          : 0;
                      const topSeg = week.dominantSegment;
                      const barLabel = `${week.weekKey} (${week.clippedStartDate} to ${week.clippedEndDate}): ${
                        week.filteredActiveMs > 0
                          ? `${formatDurationMs(week.filteredActiveMs)} active${
                              topSeg !== null ? `, top ${topSeg.name}` : ""
                            }`
                          : "no active time"
                      }${week.hasCoverageGap ? ", partial or unknown coverage" : ""}`;

                      return (
                        <button
                          key={week.weekKey}
                          ref={(node) => {
                            if (node !== null) {
                              weekBarRefs.current.set(week.weekKey, node);
                            } else {
                              weekBarRefs.current.delete(week.weekKey);
                            }
                          }}
                          type="button"
                          className={styles.weekBarButton}
                          data-testid={`quarter-week-bar-${week.weekKey}`}
                          data-selected={isSelected ? "true" : "false"}
                          aria-pressed={isSelected}
                          aria-label={barLabel}
                          tabIndex={isSelected ? 0 : -1}
                          onClick={() => selectWeek(week.weekKey)}
                          onKeyDown={(event) => handleWeekKeyDown(event, idx)}
                        >
                          {week.hasCoverageGap && (
                            <span className={styles.weekCoverageCap} aria-hidden="true" />
                          )}
                          {week.filteredActiveMs > 0 && (
                            <span
                              className={styles.weekStackColumn}
                              style={{ height: `${String(heightPct)}%` }}
                              aria-hidden="true"
                            >
                              {week.segments.map((seg) => (
                                <span
                                  key={seg.key}
                                  className={styles.weekSegment}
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
                    gridTemplateColumns: `repeat(${String(model.weeks.length)}, minmax(0, 1fr))`,
                  }}
                  aria-hidden="true"
                >
                  {model.weeks.map((week, idx) => {
                    const isMajorTick = idx % 2 === 0;
                    const isSelected = week.weekKey === selectedWeekKey;
                    const shortWeek = week.weekKey.slice(5); // "W01".."W53"
                    return (
                      <span
                        key={week.weekKey}
                        className={`${styles.trendXTick}${
                          !isMajorTick ? ` ${styles.trendXTickMinor}` : ""
                        }${isSelected ? ` ${styles.trendXTickSelected}` : ""}`}
                      >
                        {shortWeek}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {selectedWeek !== null && (
              <section
                className={styles.weekInspector}
                aria-label="Selected week details"
                data-testid="quarter-week-inspector"
              >
                <div className={styles.inspectorHeader}>
                  <div>
                    <div className={styles.inspectorTitleRow}>
                      <h3 className={styles.inspectorTitle}>
                        {selectedWeek.weekKey} ({selectedWeek.clippedStartDate} –{" "}
                        {selectedWeek.clippedEndDate})
                      </h3>
                      <span className={baseStyles.basisPill}>
                        {rollup.basis === "edited" ? "Edited" : "Observed"}
                      </span>
                      {(() => {
                        const gapLabel = formatCoverageGapLabel(selectedWeek);
                        return gapLabel !== null ? (
                          <span className={baseStyles.statusBadge} data-coverage="partial">
                            {gapLabel}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <p className={baseStyles.metaText}>
                      {String(selectedWeek.activeDays)} / {String(selectedWeek.dayCount)} active
                      days · {String(selectedWeek.percent)}% of quarterly active time
                    </p>
                  </div>
                  <div className={styles.inspectorActions}>
                    <button
                      type="button"
                      className={baseStyles.primaryActionButton}
                      onClick={() => onOpenWeek(selectedWeek.clippedStartDate)}
                    >
                      Open week in Week view
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenMonth(selectedWeek.anchorMonthKey)}
                    >
                      Open month
                    </button>
                    <button
                      type="button"
                      className={baseStyles.compactButton}
                      onClick={() => onOpenDay(selectedWeek.clippedStartDate)}
                    >
                      Open start day
                    </button>
                  </div>
                </div>

                <HorizonInspectorMetricsAndBreakdowns
                  basis={rollup.basis}
                  filteredActiveMs={selectedWeek.filteredActiveMs}
                  idleMs={selectedWeek.idleMs}
                  unknownMs={selectedWeek.unknownMs}
                  manualEntryMs={selectedWeek.manualEntryMs}
                  hiddenMs={selectedWeek.hiddenMs}
                  categorySegments={selectedWeek.categorySegments}
                  projectSegments={selectedWeek.projectSegments}
                />
              </section>
            )}
          </section>

          <section
            className={baseStyles.sectionCard}
            aria-label="Quarterly allocation shift"
            data-testid="quarter-allocation-shift"
          >
            <div className={baseStyles.sectionHeader}>
              <div>
                <h2 className={baseStyles.sectionTitle}>
                  {colorBy === "category" ? "Category" : "Project"} allocation across months
                </h2>
                <p className={baseStyles.metaText}>
                  Exact duration and share evolution from Month 1 to Month 3.
                </p>
              </div>
            </div>

            {model.allocationShift.length === 0 ? (
              <p className={baseStyles.metaText}>No matching active time in this quarter.</p>
            ) : (
              <div className={baseStyles.tableWrap}>
                <table
                  className={baseStyles.dataTable}
                  aria-label="Quarterly allocation shift table"
                >
                  <thead>
                    <tr>
                      <th scope="col">{colorBy === "category" ? "Category" : "Project"}</th>
                      {model.months.map((m) => (
                        <th key={m.monthKey} scope="col" className={baseStyles.numericCell}>
                          {formatLocalMonthLabel(m.monthKey, rollup.reportingTimeZone)}
                        </th>
                      ))}
                      <th scope="col" className={baseStyles.numericCell}>
                        Quarter
                      </th>
                      <th scope="col" className={baseStyles.numericCell}>
                        M1 → M3
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.allocationShift.map((row) => (
                      <tr key={row.key}>
                        <th scope="row" className={styles.shiftNameCell}>
                          <span className={baseStyles.nameCell}>
                            <span
                              className={
                                colorBy === "category"
                                  ? baseStyles.categoryDot
                                  : baseStyles.projectSquare
                              }
                              style={{ backgroundColor: segmentColorVar(row) }}
                              aria-hidden="true"
                            />
                            <span>{row.name}</span>
                          </span>
                        </th>
                        {row.byMonth.map((cell) => (
                          <td key={cell.monthKey} className={baseStyles.numericCell}>
                            <div className={styles.shiftCellStack}>
                              <span>
                                {formatDurationMs(cell.durationMs)} ({String(cell.percent)}%)
                              </span>
                              <span className={styles.shiftBarTrack} aria-hidden="true">
                                <span
                                  className={styles.shiftBarFill}
                                  style={{
                                    width: `${String(Math.round(cell.shareRatio * 100))}%`,
                                    backgroundColor: segmentColorVar(row),
                                  }}
                                />
                              </span>
                            </div>
                          </td>
                        ))}
                        <td className={baseStyles.numericCell}>
                          {formatDurationMs(row.totalDurationMs)} ({String(row.totalPercent)}%)
                        </td>
                        <td className={baseStyles.numericCell}>
                          {row.shiftPoints === null ? (
                            "—"
                          ) : row.shiftPoints === 0 ? (
                            "0 pp"
                          ) : (
                            <span
                              className={
                                row.shiftPoints > 0
                                  ? styles.shiftDeltaPositive
                                  : styles.shiftDeltaNegative
                              }
                            >
                              {row.shiftPoints > 0 ? "+" : "−"}
                              {String(Math.abs(row.shiftPoints))} pp
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <section className={baseStyles.sectionCard} aria-label="Quarterly summary table">
        <div className={baseStyles.sectionHeader}>
          <div>
            <h2 className={baseStyles.sectionTitle}>
              {tableTab === "week"
                ? "Weekly totals"
                : tableTab === "month"
                  ? "Monthly totals"
                  : "Daily totals"}
            </h2>
            <p className={baseStyles.metaText}>
              Accessible tabular summary reconciling every{" "}
              {tableTab === "week"
                ? "clipped ISO week"
                : tableTab === "month"
                  ? "calendar month"
                  : "local calendar day"}{" "}
              in this quarter.
            </p>
          </div>
          <div className={baseStyles.modeSwitch} role="group" aria-label="Quarterly table grouping">
            {(["week", "month", "day"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={tableTab === tab}
                onClick={() => onChangeTableTab(tab)}
              >
                {tab === "week" ? "Weekly" : tab === "month" ? "Monthly" : "Daily"}
              </button>
            ))}
          </div>
        </div>

        <div className={baseStyles.tableWrap}>
          {tableTab === "week" ? (
            <HorizonGroupedPeriodTable
              tableLabel="Weekly rollup summary"
              periodColumnLabel="Week"
              rows={buildWeeklyTableRows(rollup, onOpenWeek)}
            />
          ) : tableTab === "month" ? (
            <HorizonGroupedPeriodTable
              tableLabel="Monthly rollup summary"
              periodColumnLabel="Month"
              rows={buildMonthlyTableRows(rollup, onOpenMonth)}
            />
          ) : (
            <HorizonDailyTable
              days={rollup.byDay}
              reportingTimeZone={rollup.reportingTimeZone}
              onOpenDay={onOpenDay}
            />
          )}
        </div>
      </section>

      <HorizonBreakdownSection rollup={rollup} scope={scope} />
    </>
  );
}
