import { useEffect, useMemo, useState } from "react";
import type { DayspliceClient } from "../api/index.ts";
import type { ReportSourceIntervalV1, ReportSummaryResponseV1 } from "../../contracts/index.ts";
import {
  comparePeriods,
  cumulativeTime,
  formatDurationMs,
  previousPeriod,
  formatShortLocalDateLabel,
  periodContext,
  UNASSIGNED_FILTER_VALUE,
} from "../../domain/index.ts";
import type { InsightData } from "./ReportInsights.tsx";
import { ReportIntervalsTable } from "./ReportIntervalsTable.tsx";
import styles from "./ReportsWorkspace.module.css";
import css from "./ReportInsights.module.css";

type Summary = ReportSummaryResponseV1;
interface Result {
  readonly source: Summary;
  readonly previous: Summary | null;
}

export function PeriodComparison({
  load,
  onRefresh,
  onChangeDates,
  ...data
}: InsightData & {
  load: DayspliceClient["getReportSummary"];
  onRefresh: () => void;
  onChangeDates: (start: string, end: string) => void;
}) {
  const { report } = data;
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const period = useMemo(() => {
    const first = report.byDay[0];
    return (
      first &&
      previousPeriod(first.localDate, report.byDay.length, report.device.deviceId, report.reportingTimeZone)
    );
  }, [report]);
  useEffect(() => {
    if (!period?.range.ok) return;
    const controller = new AbortController();
    const { signal } = controller;
    void load({ timelineQuery: period.range.query, basis: report.basis, ...report.filter }, signal)
      .then((previous) => {
        if (!signal.aborted) setResult({ source: report, previous });
      })
      .catch(() => {
        if (!signal.aborted) setResult({ source: report, previous: null });
      });
    return () => controller.abort();
  }, [report, period, load, attempt]);

  const dayLabel = (date: string) => formatShortLocalDateLabel(date, report.reportingTimeZone);
  if (!period?.range.ok)
    return <p role="status">Choose a shorter range. The preceding period must fit in 336 hours.</p>;
  if (result?.source !== report)
    return (
      <p role="status" data-comparison-loading>
        Loading {dayLabel(period.start)} to {dayLabel(period.end)}…
      </p>
    );
  const { previous } = result;
  if (!previous)
    return (
      <div role="alert">
        Couldn’t load the preceding period.{" "}
        <button
          type="button"
          className={styles.compactButton}
          onClick={() => {
            setResult(null);
            setAttempt(attempt + 1);
          }}
        >
          Retry comparison
        </button>
      </div>
    );
  if (
    previous.revision !== report.revision ||
    previous.reportingTimeZone !== report.reportingTimeZone ||
    previous.device.deviceId !== report.device.deviceId ||
    previous.basis !== report.basis ||
    previous.filter.categoryId !== report.filter.categoryId ||
    previous.filter.projectId !== report.filter.projectId
  ) {
    return (
      <div role="alert">
        The report changed between reads.{" "}
        <button type="button" className={styles.secondaryButton} onClick={onRefresh}>
          Refresh both periods
        </button>
      </div>
    );
  }
  const { weekends, alternative, missingDates } = periodContext(report.byDay);
  const prior = periodContext(previous.byDay);
  const differentMix = weekends !== prior.weekends;
  const hasHistory = (summary: Summary) => summary.totals.totalActiveMs > 0 || summary.totals.idleMs > 0;
  return (
    <>
      <p className={styles.metaText}>
        Current: {dayLabel(report.byDay[0]?.localDate ?? period.start)} to{" "}
        {dayLabel(report.byDay.at(-1)?.localDate ?? period.end)}. Previous: {dayLabel(period.start)} to{" "}
        {dayLabel(period.end)} ·{" "}
        {hasHistory(previous) || previous.totals.unknownMs
          ? `${formatDurationMs(previous.totals.unknownMs)} unknown`
          : "no recorded data"}
        .{differentMix && " The periods contain different numbers of weekend days."}
        {previous.truncated || report.truncated ? " Partial coverage in this comparison." : ""} Changes
        reflect recorded time, not progress toward a target.
      </p>
      {missingDates.length > 0 && missingDates.length < report.byDay.length && (
        <p className={styles.metaText}>
          Current dates without data: {missingDates.map(dayLabel).join("; ")}
        </p>
      )}
      {prior.missingDates.length > 0 && prior.missingDates.length < previous.byDay.length && (
        <p className={styles.metaText}>
          Previous dates without data: {prior.missingDates.map(dayLabel).join("; ")}
        </p>
      )}
      {!hasHistory(previous) || !hasHistory(report) ? (
        <p role="status">
          No comparable activity for one of these periods. Missing history isn’t zero time.
          {alternative && (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => onChangeDates(alternative.start, alternative.end)}
            >
              Compare {dayLabel(alternative.start)} to {dayLabel(alternative.end)} with the three days
              before
            </button>
          )}
        </p>
      ) : (
        <ComparisonRows {...data} previous={previous} />
      )}
    </>
  );
}

function ComparisonRows({
  previous,
  report,
  showChart,
  selection,
  change,
  ...table
}: InsightData & { previous: Summary }) {
  const dateAt = (source: Summary, i: number) => {
    const date = source.byDay[i]?.localDate;
    return date ? formatShortLocalDateLabel(date, source.reportingTimeZone) : "";
  };
  const { comparisonKey: key = "project", comparisonId: id } = selection;
  const rows = useMemo(() => comparePeriods(report, previous, key), [report, previous, key]);
  const selected = rows.find((row) => row.id === id) ?? rows[0];
  const max = rows.reduce((value, row) => Math.max(value, row.now, row.prior), 1);
  const matches = (item: ReportSourceIntervalV1) =>
    ((key === "project" ? item.projectId : item.categoryId) ?? UNASSIGNED_FILTER_VALUE) === selected?.id;
  const current = cumulativeTime(report, matches);
  const prior = cumulativeTime(previous, matches);
  const peak = Math.max(...current, ...prior, 1);
  const points = (values: number[]) =>
    [0, ...values].map((ms, i) => `${(i * 800) / values.length},${120 - (120 * ms) / peak}`).join(" ");
  return (
    <>
      <div className={styles.sectionHeader}>
        <div className={styles.modeSwitch} role="group" aria-label="Compare by">
          {(["project", "category"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={value === key}
              onClick={() => {
                change({ comparisonKey: value, comparisonId: null });
              }}
            >
              {value === "project" ? "By project" : "By category"}
            </button>
          ))}
        </div>
        <div className={css.legend}>
          <span>
            <i className={css.typical} />
            Current
          </span>
          <span>
            <i className={css.selected} />
            Previous
          </span>
        </div>
      </div>
      {!selected ? (
        <p>No matching intervals.</p>
      ) : (
        <>
          <p className={css.takeaway}>
            <strong>{selected.name}</strong> ·{" "}
            {selected.delta === 0
              ? "No change in recorded time"
              : `${formatDurationMs(Math.abs(selected.delta))} ${selected.delta > 0 ? "more" : "less"} than the previous period`}
            .
          </p>
          <div className={styles.tableScroll}>
            <table className={`${styles.reportTable} ${css.compact}`} aria-label="Recorded time comparison">
              <thead>
                <tr>
                  <th>{key === "project" ? "Project" : "Category"}</th>
                  {showChart && <th className={css.pair}>Relative duration</th>}
                  <th>Current</th>
                  <th>Previous</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      <button
                        type="button"
                        aria-pressed={selected === row}
                        className={styles.compactButton}
                        onClick={() => change({ comparisonId: row.id })}
                      >
                        {row.name}
                      </button>
                    </th>
                    {showChart && (
                      <td className={css.pair}>
                        <i className={css.typical} style={{ width: `${(100 * row.now) / max}%` }} />
                        <i className={css.selected} style={{ width: `${(100 * row.prior) / max}%` }} />
                      </td>
                    )}
                    <td>{formatDurationMs(row.now)}</td>
                    <td>{formatDurationMs(row.prior)}</td>
                    <td>
                      {row.delta > 0 ? "+" : row.delta < 0 ? "−" : ""}
                      {formatDurationMs(Math.abs(row.delta))}
                      {row.percent === null
                        ? " (no baseline)"
                        : ` (${row.percent.toFixed(1).replace("-", "−")}%)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {current.length > 1 && (
            <>
              <strong>{selected.name} · cumulative recorded time</strong>
              {showChart && (
                <div className={css.plot}>
                  <div className={css.scale}>
                    <span>{formatDurationMs(peak)}</span>
                    <span>0m</span>
                  </div>
                  <svg
                    viewBox="0 0 800 120"
                    role="img"
                    aria-label="Cumulative time by day, dashed line for previous period"
                    preserveAspectRatio="none"
                  >
                    <polyline
                      className={css.typical}
                      points={points(current)}
                      vectorEffect="non-scaling-stroke"
                    />
                    <polyline
                      className={css.selected}
                      points={points(prior)}
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  <div className={css.axis}>
                    <span>Start</span>
                    {current.map((_, index) => (
                      <span key={index} title={`${dateAt(report, index)} / ${dateAt(previous, index)}`}>
                        {current.length <= 5 ? `Day ${index + 1}` : index + 1}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <details open={!showChart}>
                <summary>Daily cumulative totals</summary>
                <div className={styles.tableScroll}>
                  <table className={styles.reportTable} aria-label="Cumulative time by day">
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th>Current</th>
                        <th>Previous</th>
                      </tr>
                    </thead>
                    <tbody>
                      {current.map((value, index) => (
                        <tr key={index}>
                          <th scope="row">{index + 1}</th>
                          <td>
                            {dateAt(report, index)} · {formatDurationMs(value)}
                          </td>
                          <td>
                            {dateAt(previous, index)} · {formatDurationMs(prior[index] ?? 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
          {[report, previous].map((source) => (
            <details
              key={source.range.start}
              open={source === report ? selection.currentOpen : selection.previousOpen}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                change(source === report ? { currentOpen: open } : { previousOpen: open });
              }}
            >
              <summary>
                {source === report ? "Current" : "Previous"} intervals · {selected.name}
              </summary>
              <ReportIntervalsTable
                pageKey={`comparison:${source.range.start}:${key}:${selected.id}`}
                {...table}
                reportingTimeZone={source.reportingTimeZone}
                intervals={source.intervals.filter(matches)}
                ariaLabel={`Intervals from ${source.range.start}`}
              />
            </details>
          ))}
        </>
      )}
    </>
  );
}
