import type { BatchAssignSubmission } from "./BatchAssignControls.tsx";
import type { Ref } from "react";
import type {
  EditedTimelineResponseV1, ReportSourceIntervalV1, ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  computeFilteredActiveDurationMs, getLocalDayRange, getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey, inspectTime, matchesOrganizationFilter, reviewLabel,
  type AttentionItem, type EditedTimelineSpan, type TimelineOrganizationFilter, type WeeklyTimelineSliceResult,
} from "../../domain/index.ts";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

export interface AgendaItem extends AttentionItem {
  readonly key: string;
  readonly selection?: SelectedIntervalRef;
  readonly reportInterval?: ReportSourceIntervalV1;
}

export type AgendaSource = {
  readonly timeline: EditedTimelineResponseV1;
  readonly triggerRef: Ref<HTMLButtonElement>;
  readonly pending: number;
  readonly autopilot?: readonly { source: "autopilot"; date: string; rejected: number }[];
  readonly onAutopilot?: () => void;
  readonly onApprovals: () => void;
  readonly onSession: (start: string) => void;
  readonly busy: boolean;
  readonly onAssign?: ((submission: BatchAssignSubmission) => Promise<boolean>) | undefined;
  readonly week: WeeklyTimelineSliceResult | null;
  readonly date: string;
  readonly selected: SelectedIntervalRef | null;
  readonly basis: "edited" | "observed";
  readonly filter: TimelineOrganizationFilter;
  readonly onReveal: (selection: SelectedIntervalRef) => void;
} | {
  readonly report: ReportSummaryResponseV1;
  readonly onOpenDay: (interval: ReportSourceIntervalV1) => void;
};

function timelineItem(span: EditedTimelineSpan, selection: SelectedIntervalRef): AgendaItem {
  const { kind, start, end } = span;
  const organization = kind === "active" || kind === "manual-entry"
    ? { projectId: span.projectId, categoryId: span.categoryId } : {};
  return { kind, start, end, durationMs: span.durationMs, key: selection.selectionKey, label: reviewLabel(span),
    isContinuation: span.continuesBefore || span.continuesAfter,
    manualProject: kind === "active" && span.projectSource === "manual",
    manualCategory: kind === "active" && span.categorySource === "manual",
    site: span.kind === "active" && span.site !== undefined, selection, ...organization };
}

function reportAgenda(report: ReportSummaryResponseV1) {
  return report.byDay.map(({ localDate, filteredActiveMs }) => {
    const items: AgendaItem[] = report.intervals.filter((interval) => interval.localDate === localDate)
      .map((interval) => ({ ...interval, key: interval.id, site: interval.viaApp !== null, reportInterval: interval }));
    for (const span of report.coverageSpans ?? []) {
      if (span.localDate !== localDate) continue;
      items.push({ ...span, label: span.kind === "idle" ? "Idle" : "Unknown", key: `${span.kind}:${span.start}` });
    }
    for (const span of report.hiddenCoverage ?? []) {
      if (span.localDate !== localDate) continue;
      items.push({ ...span, kind: "hidden", label: "Hidden", key: `hidden:${span.start}` });
    }
    items.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return { range: getLocalDayRange(localDate, report.reportingTimeZone), items, activeMs: filteredActiveMs };
  });
}

export function buildAgenda(source: AgendaSource) {
  if ("report" in source) return reportAgenda(source.report);
  const { week, date, timeline, basis, filter } = source;
  const include = (span: EditedTimelineSpan) =>
    (span.kind !== "active" && span.kind !== "manual-entry") || matchesOrganizationFilter(span, filter);
  if (week) {
    return week.days.map((day) => {
      const spans = basis === "edited" ? day.editedSpans : day.observedSpans;
      const items = spans.filter(({ span }) => include(span)).map(({ span, selectionKey, continuationGroupId }) =>
        timelineItem(span, { localDate: day.localDate, selectionKey, continuationGroupId }));
      return { range: day.range, items, activeMs: inspectTime(items, day.range).totals.active };
    });
  }
  const items = timeline[basis].spans.filter(include).map((span) => {
    const selectionKey = getTimelineSpanSelectionKey(span);
    return timelineItem(span, { localDate: date, selectionKey, continuationGroupId: getTimelineSpanContinuationGroupId(span) });
  });
  return [{ range: getLocalDayRange(date, timeline.reportingTimeZone), items,
    activeMs: computeFilteredActiveDurationMs(timeline[basis].spans, filter) }];
}

export type AgendaDay = ReturnType<typeof buildAgenda>[number];
