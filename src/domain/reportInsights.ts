import { reviewContinuity } from "./reviewContinuity.ts";
import type { FocusHeatmapCell } from "./focusMetrics.ts";
import type { HeatmapTimeSlot } from "./reportPatterns.ts";
import {
  buildReportRangeQuery,
  type ActivityReport,
  type ReportCoverageSpan,
  type ReportSourceInterval,
} from "./reports.ts";
import { addCalendarDays, getLocalDayRange } from "./timeZone.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";

type DayData = Pick<ActivityReport, "reportingTimeZone" | "byDay" | "intervals"> & {
  readonly incompleteRanges?: readonly { start: string; end: string }[] | undefined;
  readonly coverageSpans?: readonly ReportCoverageSpan[] | undefined;
};

export type RibbonKey = "tool" | "project" | "category";

export function ribbonLegend<T extends { time: number }>(items: readonly T[]) {
  const ranked = items.toSorted((a, b) => b.time - a.time);
  const top = ranked.length > 10 ? ranked.slice(0, 5) : ranked;
  const remaining = ranked.slice(top.length);
  return { top, remaining, otherMs: remaining.reduce((sum, item) => sum + item.time, 0) };
}

export function ribbonGroup(item: ReportSourceInterval, key: RibbonKey) {
  if (key === "tool") return item.attributionKey;
  return key === "project" ? item.projectId : item.categoryId;
}

export function dayRibbons(report: DayData, key: RibbonKey = "category") {
  const { previous } = reviewContinuity(report);
  const spans = [...report.intervals, ...(report.coverageSpans ?? [])];
  return report.byDay.map((day) => {
    const range = getLocalDayRange(day.localDate, report.reportingTimeZone);
    const segments = spans
      .filter((span) => span.localDate === day.localDate)
      .map((span) => ({
        span,
        from: (parseIsoInstantMs(span.start) - range.startMs) / range.durationMs,
        width: span.durationMs / range.durationMs,
      }))
      .sort((a, b) => a.from - b.from);
    let switches = 0;
    for (const { span } of segments) {
      if (!("id" in span)) continue;
      const prior = previous.get(span.id);
      if (!prior || prior.localDate !== span.localDate) continue;
      const from = ribbonGroup(prior, key);
      const to = ribbonGroup(span, key);
      if (
        from &&
        to &&
        from !== to &&
        (key !== "tool" ||
          (prior.attributionKind !== "unattributed" && span.attributionKind !== "unattributed"))
      )
        switches++;
    }
    return { ...day, switches, hours: range.durationMs / 3_600_000, segments };
  });
}

function quantile(sorted: readonly number[], fraction: number) {
  const index = fraction * (sorted.length - 1);
  const low = sorted[Math.floor(index)];
  const high = sorted[Math.ceil(index)];
  if (low === undefined || high === undefined) return null;
  return low + (high - low) * (index - Math.floor(index));
}

type Sample = Pick<FocusHeatmapCell, "slotIndex" | "localDate" | "focusScore" | "intervalIds">;

export function focusRhythm(
  slots: readonly HeatmapTimeSlot[],
  cells: readonly Sample[],
  selected: string | null,
) {
  return slots.map((slot) => {
    const samples = cells.filter((cell) => cell.slotIndex === slot.slotIndex && cell.focusScore !== null);
    const scores = samples.flatMap((cell) => cell.focusScore ?? []).sort((a, b) => a - b);
    return {
      ...slot,
      count: scores.length,
      median: quantile(scores, 0.5),
      lower: quantile(scores, 0.25),
      upper: quantile(scores, 0.75),
      selected: samples.find((cell) => cell.localDate === selected)?.focusScore ?? null,
      intervalIds: new Set(samples.flatMap((cell) => cell.intervalIds)),
    };
  });
}

export function previousPeriod(first: string, days: number, deviceId: string, zone: string) {
  const start = addCalendarDays(first, -days);
  const end = addCalendarDays(first, -1);
  const range = buildReportRangeQuery({
    preset: "custom",
    deviceId,
    reportingTimeZone: zone,
    selectedDate: first,
    customStartDate: start,
    customEndDate: end,
  });
  return { start, end, range };
}

type PeriodRow = Pick<ActivityReport["byCategory"][number], "name" | "durationMs" | "filterValue">;
interface Period { readonly byCategory: readonly PeriodRow[]; readonly byProject: readonly PeriodRow[] }
export type ComparisonKey = "project" | "category";

export function comparePeriods(current: Period, previous: Period, key: ComparisonKey) {
  const rows = (report: Period) => (key === "project" ? report.byProject : report.byCategory);
  const before = new Map(rows(previous).map((row) => [row.filterValue, row]));
  const after = new Map(rows(current).map((row) => [row.filterValue, row]));
  const union = new Map([...before, ...after]);
  return Array.from(union, ([id, row]) => {
    const prior = before.get(id)?.durationMs ?? 0;
    const now = after.get(id)?.durationMs ?? 0;
    const delta = now - prior;
    return { id, name: row.name, prior, now, delta, percent: prior ? (100 * delta) / prior : null };
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.now - a.now);
}

export function cumulativeTime(
  report: Pick<DayData, "byDay" | "intervals">,
  matches: (item: ReportSourceInterval) => boolean,
) {
  const daily = new Map<string, number>();
  for (const item of report.intervals) {
    if (matches(item)) daily.set(item.localDate, (daily.get(item.localDate) ?? 0) + item.durationMs);
  }
  let total = 0;
  return report.byDay.map(({ localDate }) => {
    total += daily.get(localDate) ?? 0;
    return total;
  });
}

export function periodContext(days: ActivityReport["byDay"]) {
  const weekends = days.filter(({ localDate }) => {
    const weekday = new Date(`${localDate}T00:00:00Z`).getUTCDay();
    return weekday === 0 || weekday === 6;
  }).length;
  const last = days.findLastIndex((day) => day.totalActiveMs > 0);
  const start = days[last - 2]?.localDate;
  const end = days[last]?.localDate;
  const alternative =
    last >= 5 && start && end && days.slice(last - 5, last - 2).some((day) => day.totalActiveMs > 0)
      ? { start, end }
      : null;
  const missingDates = days
    .filter((day) => !day.totalActiveMs && !day.idleMs && !day.unknownMs && !day.hiddenMs)
    .map((day) => day.localDate);
  return { weekends, alternative, missingDates };
}
