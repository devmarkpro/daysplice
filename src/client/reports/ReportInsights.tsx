import { useId, useMemo } from "react";
import type { DayspliceClient } from "../api/index.ts";
import type { ReportSourceIntervalV1, ReportSummaryResponseV1 } from "../../contracts/index.ts";
import {
  dayRibbons,
  ribbonGroup,
  ribbonLegend,
  type RibbonKey,
  type ComparisonKey,
  focusRhythm,
  formatDurationMs,
  formatLocalDateTimePreview,
  formatShortLocalDateLabel,
  type FocusAnalysisModel,
} from "../../domain/index.ts";
import { toolIdentity } from "../day-review/toolIdentity.ts";
import { getOrganizationToneVar } from "../day-review/organizationColors.ts";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { ToolIconStack, type ToolIconStackItem } from "../ui/ToolIconStack.tsx";
import { ReportIntervalsTable, type ReportIntervalsTableProps } from "./ReportIntervalsTable.tsx";
import { PeriodComparison } from "./PeriodComparison.tsx";
import styles from "./ReportsWorkspace.module.css";
import css from "./ReportInsights.module.css";

const views = { ribbons: "Day ribbons", rhythm: "Focus rhythm", compare: "Compare periods" };
type InsightView = keyof typeof views;
export interface InsightSelection {
  readonly view: InsightView;
  readonly ribbonKey?: RibbonKey;
  readonly ribbonDate?: string;
  readonly overlay?: string;
  readonly slot?: number | null;
  readonly comparisonKey?: ComparisonKey;
  readonly comparisonId?: string | null;
  readonly currentOpen?: boolean;
  readonly previousOpen?: boolean;
}
export interface InsightData extends Pick<
  ReportIntervalsTableProps,
  "projectMap" | "categoryMap" | "onOpenIntervalInDayView"
> {
  readonly report: ReportSummaryResponseV1;
  readonly showChart: boolean;
  readonly selection: InsightSelection;
  readonly change: (patch: Partial<InsightSelection>) => void;
}
interface Props extends InsightData {
  readonly focus: FocusAnalysisModel;
  readonly onRefresh: () => void;
  readonly onChangeDates: (start: string, end: string) => void;
  readonly load: DayspliceClient["getReportSummary"];
}

export function ReportInsights({ focus, load, onChangeDates, onRefresh, ...data }: Props) {
  const {
    report,
    selection: { view },
  } = data;
  return (
    <section id="insights" className={styles.sectionPanel} aria-label="Time insights">
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>
            {view === "ribbons"
              ? "How did your days unfold?"
              : view === "rhythm"
                ? "How did focus vary by time of day?"
                : "Where did your time shift?"}
          </h2>
          <p className={styles.metaText}>
            {report.basis === "edited" ? "Edited" : "Observed"} · {report.reportingTimeZone} ·{" "}
            {formatDurationMs(report.totals.unknownMs)} unknown
          </p>
        </div>
        <div role="group" aria-label="Insight view" className={`${styles.modeSwitch} ${css.views}`}>
          {(Object.keys(views) as InsightView[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => data.change({ view: key })}
            >
              {views[key]}
            </button>
          ))}
        </div>
      </div>
      {view === "ribbons" && <Ribbons {...data} />}
      {view === "rhythm" && <Rhythm {...data} focus={focus} />}
      {view === "compare" && (
        <PeriodComparison {...data} load={load} onRefresh={onRefresh} onChangeDates={onChangeDates} />
      )}
    </section>
  );
}

function Ribbons({ report, showChart, selection, change, ...table }: InsightData) {
  const unclassified =
    report.totals.filteredActiveMs > 0 &&
    report.totals.unassignedCategoryMs === report.totals.filteredActiveMs;
  const { ribbonKey: key = unclassified ? "tool" : "category", ribbonDate: date } = selection;
  const rows = useMemo(() => dayRibbons(report, key), [report, key]);
  const busiest = rows.reduce<(typeof rows)[number] | undefined>(
    (best, row) => (!best || row.switches > best.switches ? row : best),
    undefined,
  );
  const zone = report.reportingTimeZone;
  const available =
    key === "tool" ? report.byAttribution : key === "project" ? report.byProject : report.byCategory;
  const legend = available.map((item) => {
    if ("kind" in item)
      return {
        id: item.key,
        label: item.label,
        time: item.durationMs,
        toolKind: item.kind === "site" || item.kind === "app" ? item.kind : null,
        color:
          item.kind === "unattributed"
            ? "var(--ds-category-unassigned)"
            : toolIdentity(item.label, item.kind === "site").tone,
      };
    return {
      id: item.filterValue,
      label: item.name,
      time: item.durationMs,
      toolKind: null,
      color: getOrganizationToneVar(item.color),
    };
  });
  const groups = new Map(legend.map((item) => [item.id, item]));
  const { top, remaining, otherMs } = ribbonLegend(legend);
  const remainingToolIcons: ToolIconStackItem[] = remaining
    .filter((item): item is typeof item & { readonly toolKind: "site" | "app" } => item.toolKind !== null)
    .map((item) => ({ key: item.id, label: item.label, kind: item.toolKind }));
  const pattern = useId();
  function group(span: ReportSourceIntervalV1) {
    const id = ribbonGroup(span, key);
    return (id && groups.get(id)) || { label: "Unassigned", color: "var(--ds-category-unassigned)" };
  }
  const detail = rows.find((row) => row.localDate === date);
  const dayIntervals = detail ? report.intervals.filter((item) => item.localDate === date) : [];
  const blank =
    report.filter.projectId || report.filter.categoryId || report.totals.hiddenMs || !report.coverageSpans
      ? "Not shown or no data"
      : "No data";
  return (
    <>
      {showChart && (
        <>
          <div className={styles.sectionHeader}>
            <label className={css.control}>
              Color ribbons by
              <select
                className={styles.dateInput}
                value={key}
                onChange={(event) => change({ ribbonKey: event.target.value as RibbonKey })}
              >
                <option value="category">Category</option>
                <option value="project">Project</option>
                <option value="tool">Tool</option>
              </select>
            </label>
            <div className={css.legend}>
              <span>
                <i className={css.idle} />
                Idle
              </span>
              <span>
                <i className={css.unknown} />
                Unknown
              </span>
              <span>
                <i className={css.blank} />
                {blank}
              </span>
            </div>
          </div>
          {busiest && busiest.switches > 0 && (
            <p className={css.takeaway}>
              <strong>{formatShortLocalDateLabel(busiest.localDate, zone)}</strong> · {busiest.switches}{" "}
              direct {key} {busiest.switches === 1 ? "switch" : "switches"}, the most in this range. Breaks
              and {key === "tool" ? "unattributed" : "unassigned"} time don’t count.
            </p>
          )}
          <div className={css.ribbons}>
            <div className={css.ribbon}>
              <span />
              <div className={css.axis}>
                {["00", "06", "12", "18", "24"].map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
              <span>Active</span>
            </div>
            {rows.map(({ localDate, hours, segments, filteredActiveMs }) => (
              <div key={localDate} className={css.ribbon}>
                <button
                  type="button"
                  aria-pressed={date === localDate}
                  title="Inspect this day"
                  onClick={() => change({ ribbonDate: date === localDate ? "" : localDate })}
                >
                  {formatShortLocalDateLabel(localDate, zone)}
                  {hours !== 24 && ` (${hours}h)`}
                </button>
                <div className={css.track}>
                  {segments.length > 80 ? (
                    <button
                      type="button"
                      className={css.denseTrack}
                      aria-label={`Inspect activity on ${formatShortLocalDateLabel(localDate, zone)}`}
                      onClick={() => change({ ribbonDate: localDate })}
                    >
                      <svg viewBox="0 0 1440 24" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                          <pattern
                            id={`${pattern}-${localDate}`}
                            patternUnits="userSpaceOnUse"
                            width="6"
                            height="6"
                            patternTransform="rotate(30)"
                          >
                            <rect width="2" height="6" fill="var(--ds-edge-strong)" />
                          </pattern>
                        </defs>
                        {segments.map(({ span, from, width }) => (
                          <rect
                            key={`${span.kind}:${span.start}`}
                            x={from * 1440}
                            y={span.kind === "idle" ? 9 : 0}
                            width={width * 1440}
                            height={span.kind === "idle" ? 6 : 24}
                            fill={
                              "id" in span
                                ? group(span).color
                                : span.kind === "idle"
                                  ? "var(--ds-chart-idle)"
                                  : `url(#${pattern}-${localDate})`
                            }
                          />
                        ))}
                      </svg>
                    </button>
                  ) : (
                    segments.map(({ span, from, width }) => {
                      const position = { left: `${from * 100}%`, width: `${width * 100}%` };
                      const time = formatLocalDateTimePreview(span.start, zone, localDate);
                      if (!("id" in span))
                        return (
                          <span
                            key={`${span.kind}:${span.start}`}
                            className={css[span.kind]}
                            style={position}
                            title={`${time} · ${span.kind} · ${formatDurationMs(span.durationMs)}`}
                          />
                        );
                      const { label: groupName, color } = group(span);
                      const label = [
                        time,
                        span.label,
                        ...(groupName === span.label ? [] : [groupName]),
                        formatDurationMs(span.durationMs),
                      ].join(" · ");
                      return (
                        <button
                          key={span.id}
                          type="button"
                          tabIndex={-1}
                          title={label}
                          aria-label={`Open ${formatShortLocalDateLabel(localDate, zone)} ${label}`}
                          style={{ ...position, background: color }}
                          onClick={(event) => {
                            if (
                              event.currentTarget.offsetWidth < 24 ||
                              window.matchMedia?.("(pointer: coarse)").matches
                            ) {
                              change({ ribbonDate: localDate });
                            } else table.onOpenIntervalInDayView(span);
                          }}
                        />
                      );
                    })
                  )}
                </div>
                <strong>{formatDurationMs(filteredActiveMs)}</strong>
              </div>
            ))}
          </div>
          <div className={css.legend}>
            {top.map((item) => (
              <span key={item.id}>
                <i style={{ background: item.color }} />
                {item.toolKind !== null && (
                  <ToolIcon label={item.label} kind={item.toolKind} size="compact" />
                )}
                {item.label} · {formatDurationMs(item.time)}
              </span>
            ))}
          </div>
          {remaining.length > 0 && (
            <details>
              <summary className={css.otherSummary}>
                {remainingToolIcons.length > 0 && <ToolIconStack items={remainingToolIcons} />}
                <span>
                  Other ({remaining.length}) · {formatDurationMs(otherMs)}
                </span>
              </summary>
              <div className={css.legend}>
                {remaining.map((item) => (
                  <span key={item.id}>
                    <i style={{ background: item.color }} />
                    {item.toolKind !== null && (
                      <ToolIcon label={item.label} kind={item.toolKind} size="compact" />
                    )}
                    {item.label} · {formatDurationMs(item.time)}
                  </span>
                ))}
              </div>
            </details>
          )}
          {unclassified && key === "tool" && (
            <p className={styles.metaText}>No categories assigned. Showing tools from captured activity.</p>
          )}
          <p className={styles.metaText}>
            Select a date or a short block for details. On touchscreens, tap a block to inspect the day.
            Each row spans midnight to midnight.
            {rows.some((row) => row.hours !== 24) &&
              " On clock-change days the scale stretches to the day’s actual length. Use the table for local times."}
          </p>
        </>
      )}
      {(!showChart || detail) && (
        <>
          <div className={styles.tableScroll}>
            <table className={styles.reportTable} aria-label="Day ribbon totals">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Active</th>
                  <th>Idle</th>
                  <th>Unknown</th>
                  <th>Hidden</th>
                </tr>
              </thead>
              <tbody>
                {(showChart && detail ? [detail] : rows).map((row) => (
                  <tr key={row.localDate}>
                    <th scope="row">{formatShortLocalDateLabel(row.localDate, zone)}</th>
                    {[row.filteredActiveMs, row.idleMs, row.unknownMs, row.hiddenMs].map((ms, index) => (
                      <td key={index}>{formatDurationMs(ms)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ReportIntervalsTable
            {...table}
            pageKey={`ribbons:${showChart && detail ? detail.localDate : "all"}`}
            ariaLabel="Day ribbon intervals"
            reportingTimeZone={zone}
            intervals={showChart && detail ? dayIntervals : report.intervals}
          />
        </>
      )}
    </>
  );
}

function Rhythm({
  focus,
  report,
  showChart,
  selection,
  change,
  ...table
}: InsightData & { focus: FocusAnalysisModel }) {
  const { overlay: date = "", slot } = selection;
  const selected = focus.days.includes(date)
    ? date
    : (focus.daily.find((day) => day.activeMs > 0)?.localDate ?? "");
  const bins = useMemo(() => focusRhythm(focus.slots, focus.cells, selected), [focus, selected]);
  const peak = bins.filter((bin) => bin.count >= 3).sort((a, b) => Number(b.median) - Number(a.median))[0];
  const active = bins.find((bin) => bin.slotIndex === slot && bin.count);
  const x = (index: number) => ((index + 0.5) * 960) / bins.length;
  if (!bins.some((bin) => bin.count))
    return (
      <p className={styles.metaText}>
        {focus.totalActiveMs
          ? "No scored intervals for this grouping. Choose App / site under Focus or assign categories."
          : "No scored intervals in this range. Idle and unknown time are not scores of zero."}
      </p>
    );
  return (
    <>
      <div className={styles.sectionHeader}>
        <label className={css.control}>
          Overlay day
          <select
            className={styles.dateInput}
            value={selected}
            onChange={(event) => change({ overlay: event.target.value })}
          >
            {focus.days.map((day) => (
              <option key={day} value={day}>
                {formatShortLocalDateLabel(day, report.reportingTimeZone)}
              </option>
            ))}
          </select>
        </label>
        <div className={css.legend}>
          <span>
            <i className={css.typical} />
            Median
          </span>
          <span>
            <i className={css.band} />
            Middle 50%
          </span>
          <span>
            <i className={css.selected} />
            Selected day
          </span>
        </div>
      </div>
      {peak && (
        <p className={css.takeaway}>
          <strong>{peak.rangeLabel}</strong> · Highest median focus: {peak.median}/100 across {peak.count}{" "}
          days, among bins with at least three scores.
        </p>
      )}
      {showChart && (
        <div className={css.plot}>
          <div className={css.scale}>
            <span>100</span>
            <span>50</span>
            <span>0</span>
          </div>
          <svg
            viewBox="0 0 960 200"
            preserveAspectRatio="none"
            role="img"
            aria-label="Focus score by local time, out of 100"
          >
            {bins.map((bin, index) => {
              const prev = bins[index - 1];
              if (bin.median === null) return null;
              return (
                <g key={index}>
                  {bin.count >= 3 && prev && prev.count >= 3 && (
                    <polygon
                      className={css.band}
                      points={`${x(index - 1)},${200 - 2 * Number(prev.lower)} ${x(index)},${200 - 2 * Number(bin.lower)} ${x(index)},${200 - 2 * Number(bin.upper)} ${x(index - 1)},${200 - 2 * Number(prev.upper)}`}
                    />
                  )}
                  {(["median", "selected"] as const).map((series) => {
                    const value = bin[series];
                    const last = prev?.[series];
                    if (value === null) return null;
                    return (
                      <g key={series} className={series === "median" ? css.typical : css.selected}>
                        {last != null &&
                          (series === "selected" || (bin.count >= 3 && prev && prev.count >= 3)) && (
                            <line
                              x1={x(index - 1)}
                              x2={x(index)}
                              y1={200 - last * 2}
                              y2={200 - value * 2}
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                        <circle
                          cx={x(index)}
                          cy={200 - value * 2}
                          r={series === "median" ? 5 : 3}
                          className={series === "median" && bin.count < 3 ? css.sparse : undefined}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          <div className={css.axis}>
            {["00", "06", "12", "18", "24"].map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </div>
      )}
      <p className={styles.metaText}>
        Scores use the {focus.binMinutes}-minute bins and settings from Focus. Hollow points have fewer than
        three scored days. Gaps are not zeroes.
      </p>
      <div className={styles.tableScroll}>
        <table className={`${styles.reportTable} ${css.compact}`} aria-label="Focus rhythm by clock time">
          <thead>
            <tr>
              <th>Time</th>
              <th>Days</th>
              <th>Median</th>
              <th>Middle 50%</th>
              <th>Overlay</th>
            </tr>
          </thead>
          <tbody>
            {bins
              .filter((bin) => bin.count)
              .map((bin) => (
                <tr key={bin.slotIndex}>
                  <th scope="row">
                    <button
                      type="button"
                      className={styles.compactButton}
                      aria-pressed={active === bin}
                      onClick={() => change({ slot: active === bin ? null : bin.slotIndex })}
                    >
                      {bin.rangeLabel}
                    </button>
                  </th>
                  <td>{bin.count}</td>
                  <td>{bin.median}</td>
                  <td>
                    {bin.count >= 3
                      ? `${Math.round(Number(bin.lower))} to ${Math.round(Number(bin.upper))}`
                      : "Too few days"}
                  </td>
                  <td>{bin.selected ?? "No score"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {active && (
        <ReportIntervalsTable
          {...table}
          pageKey={`rhythm:${focus.binMinutes}:${active.slotIndex}`}
          ariaLabel="Focus rhythm intervals"
          reportingTimeZone={report.reportingTimeZone}
          intervals={report.intervals.filter((item) => active.intervalIds.has(item.id))}
        />
      )}
    </>
  );
}
