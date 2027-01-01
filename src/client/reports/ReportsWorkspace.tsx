import { usePhoneLayout } from "../ui/usePhoneLayout.ts";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { ToolIconStack, type ToolIconStackItem } from "../ui/ToolIconStack.tsx";
import { TimeInspector } from "../day-review/TimeInspector.tsx";
import { lazy, Suspense, useId, useMemo, useState, type CSSProperties } from "react";
import type {
  OrganizationColorV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  computeFocusAnalysis,
  DEFAULT_FOCUS_METRIC_SETTINGS,
  filterReportIntervals,
  formatDurationMs,
  formatLocalDateInTimeZone,
  formatShortLocalDateLabel,
  groupDenseReportItems,
  REPORT_OTHER_GROUP_KEY,
  serializeReportCsv,
  sumReportIntervalsDurationMs,
  UNASSIGNED_FILTER_VALUE,
  type FocusMetricSettings,
  type HeatmapBinMinutes,
  type ReportRangePreset,
} from "../../domain/index.ts";
import { downloadTextBlobFile } from "../shared/downloadBlob.ts";
import { ReportNavigation, useReportSection, type ReportSection } from "./ReportNavigation.tsx";
import { OrganizeSection, type OrganizeApi } from "./OrganizeSection.tsx";
import { ReportInsights, type InsightSelection } from "./ReportInsights.tsx";
import type { DayspliceClient } from "../api/index.ts";
import type { AsyncResource } from "../day-review/useDayReview.ts";
import { CategoryDistributionRing } from "./CategoryDistributionRing.tsx";
import { CategoryTreemapSection } from "./CategoryTreemapSection.tsx";
import type { EChartsBarItem } from "./EChartsBarPrototype.tsx";
import { colorVarForCategoryColor } from "./echartsTheme.ts";
import { FocusAnalysisSection } from "./FocusAnalysisSection.tsx";
import { formatAttributionKindBadge, ReportIntervalsTable, ReportPages } from "./ReportIntervalsTable.tsx";
import { ReportSankeySection } from "./ReportSankeySection.tsx";
import { ReportGraphSection } from "./graph/ReportGraphSection.tsx";
import { DEFAULT_ACTIVITY_GRAPH_UI_STATE, type ActivityGraphUiState } from "./graph/graphPresentation.ts";
import styles from "./ReportsWorkspace.module.css";
import { WeeklyCategoryHeatmap } from "./WeeklyCategoryHeatmap.tsx";

const LazyEChartsBarPrototype = lazy(() => import("./EChartsBarPrototype.tsx"));

export type ReportDimension = "categories" | "projects" | "attribution" | "days";
export type ReportDisplayMode = "chart-and-table" | "table-only";

export type ReportDrilldownSelection =
  | {
      readonly kind: "category";
      readonly key: string;
      readonly categoryId: string | null;
      readonly label: string;
    }
  | {
      readonly kind: "project";
      readonly key: string;
      readonly projectId: string | null;
      readonly label: string;
    }
  | {
      readonly kind: "attribution";
      readonly key: string;
      readonly attributionKey: string;
      readonly label: string;
    }
  | {
      readonly kind: "day";
      readonly key: string;
      readonly localDate: string;
      readonly label: string;
    };

export interface ReportUiSnapshot {
  readonly section?: ReportSection;
  readonly insight?: InsightSelection;
  readonly pages?: Readonly<Record<string, number>>;
  readonly displayMode?: ReportDisplayMode;
  readonly dimension: ReportDimension;
  readonly drilldown: ReportDrilldownSelection | null;
  readonly otherExpanded: boolean;
  readonly ringOtherExpanded?: boolean;
  readonly heatmapBinMinutes?: HeatmapBinMinutes;
  readonly heatmapSelectedCellKey?: string | null;
  readonly focusSettings?: FocusMetricSettings;
  readonly focusSelectedCellKey?: string | null;
  readonly focusSelectedDate?: string | null;
  readonly treemapCategoryFilter?: string | null;
  readonly treemapSelectedTileKey?: string | null;
  readonly sankeySelectedId?: string | null;
  readonly sankeyOtherExpanded?: boolean;
  readonly graph?: ActivityGraphUiState;
}

export interface ReportsWorkspaceProps {
  readonly narrative?: React.ReactNode;
  /** Groups unassigned time and opens the rule builder. */
  readonly organize: OrganizeApi;
  readonly loadReportSummary: DayspliceClient["getReportSummary"];
  readonly reportResource: AsyncResource<ReportSummaryResponseV1> | null;
  readonly rangeError: string | null;
  readonly preset: ReportRangePreset;
  readonly customStartDate: string;
  readonly customEndDate: string;
  readonly initialSnapshot?: ReportUiSnapshot | null;
  readonly onChangePreset: (preset: ReportRangePreset) => void;
  readonly onChangeCustomDates: (startDate: string, endDate: string) => void;
  readonly onRetry: () => void;
  readonly onOpenIntervalInDayView: (
    interval: ReportSourceIntervalV1,
    snapshot: ReportUiSnapshot,
  ) => void;
}

interface DimensionTableRow {
  readonly key: string;
  readonly label: string;
  readonly fullLabel: string;
  readonly colorVar: string;
  readonly iconKind?: "site" | "app";
  readonly stackItems?: readonly ToolIconStackItem[];
  readonly kindBadge: string | null;
  readonly detail: string;
  readonly durationMs: number;
  readonly percent: number;
  readonly spanCount: number | null;
  readonly isOther: boolean;
  readonly drilldown: ReportDrilldownSelection | null;
}

const DIMENSION_QUESTIONS: Readonly<Record<ReportDimension, { readonly title: string; readonly subtitle: string }>> = {
  categories: {
    title: "Where did active time go by category?",
    subtitle: "Includes Unassigned active time explicitly; Unknown coverage is shown separately in coverage.",
  },
  projects: {
    title: "Which projects received active time?",
    subtitle: "Independent of category; manual entries and captured spans use the same basis totals.",
  },
  attribution: {
    title: "Which apps and websites were used?",
    subtitle: "Attributed websites replace browser app time without double counting; manual entries without an app stay Unattributed.",
  },
  days: {
    title: "How did active time spread across local days?",
    subtitle: "Overnight intervals clip cleanly at local midnight in the reporting timezone.",
  },
};

function formatReportRangeBanner(report: ReportSummaryResponseV1): string {
  const startDate = formatLocalDateInTimeZone(
    Date.parse(report.range.start),
    report.reportingTimeZone,
  );
  const endInstantMs = Math.max(
    Date.parse(report.range.start),
    Date.parse(report.range.end) - 1,
  );
  const endDate = formatLocalDateInTimeZone(endInstantMs, report.reportingTimeZone);
  const datesLabel =
    startDate === endDate
      ? formatShortLocalDateLabel(startDate, report.reportingTimeZone)
      : `${formatShortLocalDateLabel(startDate, report.reportingTimeZone)} – ${formatShortLocalDateLabel(endDate, report.reportingTimeZone)}`;
  return `${datesLabel} · ${report.device.deviceId} · ${report.reportingTimeZone}`;
}

function makeGroupedOtherRow(
  entry: { readonly key: string; readonly label: string; readonly durationMs: number; readonly percent: number },
  pluralSubject: string,
): DimensionTableRow {
  return {
    key: entry.key,
    label: entry.label,
    fullLabel: entry.label,
    colorVar: "--ds-category-unassigned",
    kindBadge: "Grouped",
    detail: `Select to expand remaining ${pluralSubject}`,
    durationMs: entry.durationMs,
    percent: entry.percent,
    spanCount: null,
    isOther: true,
    drilldown: null,
  };
}

function buildOrgDimensionRows(
  rows: readonly {
    readonly id: string | null;
    readonly filterValue: string;
    readonly name: string;
    readonly color: OrganizationColorV1;
    readonly archived: boolean;
    readonly durationMs: number;
    readonly spanCount: number;
  }[],
  kind: "category" | "project",
  totalMs: number,
  otherExpanded: boolean,
): DimensionTableRow[] {
  const prefix = kind === "category" ? "cat" : "proj";
  const plural = kind === "category" ? "categories" : "projects";
  const grouped = groupDenseReportItems(
    rows.map((row) => ({
      key: `${prefix}:${row.filterValue}`,
      label: row.archived ? `${row.name} (Archived)` : row.name,
      durationMs: row.durationMs,
      raw: row,
    })),
    totalMs,
    { maxVisible: 6, expanded: otherExpanded },
  );
  return grouped.map((entry) => {
    if (entry.isOther || entry.item === null) {
      return makeGroupedOtherRow(entry, plural);
    }
    const row = entry.item.raw;
    return {
      key: entry.key,
      label: entry.label,
      fullLabel: entry.label,
      colorVar: colorVarForCategoryColor(row.id, row.color),
      kindBadge: row.id === null ? "Unassigned" : null,
      detail: `${String(row.spanCount)} ${row.spanCount === 1 ? "span" : "spans"}`,
      durationMs: row.durationMs,
      percent: entry.percent,
      spanCount: row.spanCount,
      isOther: false,
      drilldown:
        kind === "category"
          ? { kind: "category", key: entry.key, categoryId: row.id, label: entry.label }
          : { kind: "project", key: entry.key, projectId: row.id, label: entry.label },
    };
  });
}

export function ReportsWorkspace({
  narrative,
  organize,
  loadReportSummary,
  reportResource,
  rangeError,
  preset,
  customStartDate,
  customEndDate,
  initialSnapshot,
  onChangePreset,
  onChangeCustomDates,
  onRetry,
  onOpenIntervalInDayView,
}: ReportsWorkspaceProps) {
  const customStartId = useId();
  const customEndId = useId();
  const breakdownHeadingId = useId();
  const drilldownHeadingId = useId();

  const [chosenDimension, setDimension] = useState<ReportDimension | undefined>(
    initialSnapshot?.dimension,
  );
  const phone = usePhoneLayout();
  const { section, showing, choose } = useReportSection(initialSnapshot?.section);
  const [displayMode, setDisplayMode] = useState<ReportDisplayMode>(initialSnapshot?.displayMode ?? "chart-and-table");
  const [otherExpanded, setOtherExpanded] = useState(initialSnapshot?.otherExpanded ?? false);
  const [ringOtherExpanded, setRingOtherExpanded] = useState(
    initialSnapshot?.ringOtherExpanded ?? false,
  );
  const [heatmapBinMinutes, setHeatmapBinMinutes] = useState<HeatmapBinMinutes>(
    initialSnapshot?.heatmapBinMinutes ?? 60,
  );
  const [heatmapSelectedCellKey, setHeatmapSelectedCellKey] = useState<string | null>(
    initialSnapshot?.heatmapSelectedCellKey ?? null,
  );
  const [focusSettings, setFocusSettings] = useState<FocusMetricSettings>(
    initialSnapshot?.focusSettings ?? DEFAULT_FOCUS_METRIC_SETTINGS,
  );
  const [focusSelectedCellKey, setFocusSelectedCellKey] = useState<string | null>(
    initialSnapshot?.focusSelectedCellKey ?? null,
  );
  const [focusSelectedDate, setFocusSelectedDate] = useState<string | null>(
    initialSnapshot?.focusSelectedDate ?? null,
  );
  const [treemapCategoryFilter, setTreemapCategoryFilter] = useState<string | null>(
    initialSnapshot?.treemapCategoryFilter ?? null,
  );
  const [treemapSelectedTileKey, setTreemapSelectedTileKey] = useState<string | null>(
    initialSnapshot?.treemapSelectedTileKey ?? null,
  );
  const [sankeySelectedId, setSankeySelectedId] = useState<string | null>(
    initialSnapshot?.sankeySelectedId ?? null,
  );
  const [sankeyOtherExpanded, setSankeyOtherExpanded] = useState(
    initialSnapshot?.sankeyOtherExpanded ?? false,
  );
  const [graphState, setGraphState] = useState<ActivityGraphUiState>(
    initialSnapshot?.graph ?? DEFAULT_ACTIVITY_GRAPH_UI_STATE,
  );
  const [drilldown, setDrilldown] = useState<ReportDrilldownSelection | null>(
    initialSnapshot?.drilldown ?? null,
  );
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const [csvNotice, setCsvNotice] = useState<
    {
      readonly reportRef: ReportSummaryResponseV1;
      readonly kind: "ok" | "error";
      readonly message: string;
    } | null
  >(null);

  const report = reportResource?.status === "ready" ? reportResource.data : null;
  const unclassified = report && report.totals.filteredActiveMs > 0 && report.totals.filteredActiveMs === report.totals.unassignedCategoryMs;
  const dimension = chosenDimension ?? (unclassified ? "attribution" : "categories");
  if (report && chosenDimension === undefined) setDimension(dimension);
  const [pages, setPages] = useState<Readonly<Record<string, number>>>(initialSnapshot?.pages ?? {});
  const [insight, setInsight] = useState<InsightSelection>(initialSnapshot?.insight ?? { view: "ribbons" });
  if (report && insight.ribbonKey === undefined) setInsight({...insight,ribbonKey:unclassified?"tool":"category"});
  const focus = useMemo(() => report && computeFocusAnalysis({
    reportingTimeZone: report.reportingTimeZone,
    rangeStart: report.range.start,
    rangeEnd: report.range.end,
    byDay: report.byDay,
    intervals: report.intervals,
    ...(report.coverageSpans !== undefined ? { coverageSpans: report.coverageSpans } : {}),
    incompleteRanges: report.incompleteRanges,
    categories: report.categories,
    projects: report.projects,
    binMinutes: heatmapBinMinutes,
    settings: focusSettings,
  }), [report, heatmapBinMinutes, focusSettings]);
  const activeCsvNotice =
    csvNotice !== null && report !== null && csvNotice.reportRef === report ? csvNotice : null;

  function handleExportCsv(): void {
    if (report === null) {
      return;
    }
    const hasPartialCoverage =
      report.truncated ||
      report.incompleteRanges.length > 0 ||
      (report.webIncompleteRanges?.length ?? 0) > 0;

    try {
      const csv = serializeReportCsv({
        basis: report.basis,
        reportingTimeZone: report.reportingTimeZone,
        deviceId: report.device.deviceId,
        range: report.range,
        filter: report.filter,
        partialCoverage: hasPartialCoverage,
        projects: report.projects,
        categories: report.categories,
        intervals: report.intervals,
      });

      if (csv.totalDurationMs !== report.totals.filteredActiveMs) {
        setCsvNotice({
          reportRef: report,
          kind: "error",
          message: "CSV duration did not reconcile with the filtered report total; export canceled.",
        });
        return;
      }

      downloadTextBlobFile(csv.content, csv.mimeType, csv.filename);

      const partialNote = hasPartialCoverage ? " Partial watcher coverage flagged." : "";
      setCsvNotice({
        reportRef: report,
        kind: "ok",
        message: csv.isEmpty
          ? `Exported empty filtered report (${csv.filename}) with selected basis, timezone, and range (0m).${partialNote}`
          : `Exported ${String(csv.intervalRowCount)} filtered ${csv.intervalRowCount === 1 ? "row" : "rows"} (${formatDurationMs(csv.totalDurationMs)}) as ${csv.filename}. Private titles, full URLs, and notes omitted.${partialNote}`,
      });
    } catch {
      setCsvNotice({
        reportRef: report,
        kind: "error",
        message: "Could not start the CSV download in this browser environment.",
      });
    }
  }

  function handleChangeSharedBinMinutes(next: HeatmapBinMinutes): void {
    setInsight((state) => ({ ...state, slot: null }));
    setHeatmapBinMinutes(next);
    setHeatmapSelectedCellKey(null);
    setFocusSelectedCellKey(null);
  }

  const projectMap = useMemo(
    () => new Map((report?.projects ?? []).map((item) => [item.id, item])),
    [report?.projects],
  );
  const categoryMap = useMemo(
    () => new Map((report?.categories ?? []).map((item) => [item.id, item])),
    [report?.categories],
  );

  const dimensionRows = useMemo<readonly DimensionTableRow[]>(() => {
    if (report === null) {
      return [];
    }
    const totalMs = report.totals.filteredActiveMs;

    if (dimension === "categories") {
      return buildOrgDimensionRows(
        report.byCategory.map((row) => ({ ...row, id: row.categoryId })),
        "category",
        totalMs,
        otherExpanded,
      );
    }

    if (dimension === "projects") {
      return buildOrgDimensionRows(
        report.byProject.map((row) => ({ ...row, id: row.projectId })),
        "project",
        totalMs,
        otherExpanded,
      );
    }

    if (dimension === "attribution") {
      const grouped = groupDenseReportItems(
        report.byAttribution.map((row) => ({
          key: row.key,
          label: row.label,
          durationMs: row.durationMs,
          raw: row,
        })),
        totalMs,
        { maxVisible: 6, expanded: otherExpanded },
      );
      const visibleKeys = new Set(
        grouped
          .filter((entry) => !entry.isOther && entry.item !== null)
          .map((entry) => entry.key),
      );
      const hiddenStackItems: ToolIconStackItem[] = report.byAttribution
        .filter(
          (row) => !visibleKeys.has(row.key) && (row.kind === "site" || row.kind === "app"),
        )
        .map((row) => ({
          key: row.key,
          label: row.label,
          kind: row.kind === "site" ? "site" : "app",
        }));
      return grouped.map((entry) => {
        if (entry.isOther || entry.item === null) {
          return {
            ...makeGroupedOtherRow(entry, "apps and sites"),
            ...(hiddenStackItems.length > 0 ? { stackItems: hiddenStackItems } : {}),
          };
        }
        const row = entry.item.raw;
        const viaDetail = row.viaApps.length > 0 ? `via ${row.viaApps.join(", ")}` : "";
        const colorVar =
          row.kind === "site"
            ? "--ds-color-sky"
            : row.kind === "app"
              ? "--ds-color-teal"
              : "--ds-category-unassigned";
        return {
          key: entry.key,
          label: row.label,
          fullLabel: viaDetail.length > 0 ? `${row.label} (${viaDetail})` : row.label,
          colorVar,
          ...(row.kind === "site" || row.kind === "app" ? { iconKind: row.kind } : {}),
          kindBadge: formatAttributionKindBadge(row.kind),
          detail:
            viaDetail.length > 0
              ? viaDetail
              : `${String(row.spanCount)} ${row.spanCount === 1 ? "interval" : "intervals"}`,
          durationMs: row.durationMs,
          percent: row.percent,
          spanCount: row.spanCount,
          isOther: false,
          drilldown: {
            kind: "attribution",
            key: entry.key,
            attributionKey: row.key,
            label: row.label,
          },
        };
      });
    }

    return report.byDay.map((row) => {
      const label = formatShortLocalDateLabel(row.localDate, report.reportingTimeZone);
      return {
        key: `day:${row.localDate}`,
        label,
        fullLabel: `${label} (${row.localDate})`,
        colorVar: "--ds-accent-apricot",
        kindBadge: null,
        detail:
          row.unknownMs > 0
            ? `Idle ${formatDurationMs(row.idleMs)} · Unknown ${formatDurationMs(row.unknownMs)}`
            : `Idle ${formatDurationMs(row.idleMs)}`,
        durationMs: row.filteredActiveMs,
        percent: row.percent,
        spanCount: null,
        isOther: false,
        drilldown: {
          kind: "day",
          key: `day:${row.localDate}`,
          localDate: row.localDate,
          label,
        },
      };
    });
  }, [report, dimension, otherExpanded]);

  const rawItemCount =
    report === null
      ? 0
      : dimension === "categories"
        ? report.byCategory.length
        : dimension === "projects"
          ? report.byProject.length
          : dimension === "attribution"
            ? report.byAttribution.length
            : report.byDay.length;

  const canToggleOther = dimension !== "days" && rawItemCount > 7;

  const chartItems = useMemo<readonly EChartsBarItem[]>(
    () =>
      dimensionRows.map((row) => ({
        key: row.key,
        label: row.label,
        fullLabel: row.fullLabel,
        durationMs: row.durationMs,
        durationLabel: formatDurationMs(row.durationMs),
        percent: row.percent,
        colorVar: row.colorVar,
        detail: row.detail,
      })),
    [dimensionRows],
  );

  // Derive effective drilldown membership against the currently loaded report so stale slices
  // (e.g. Unattributed after switching Edited -> Observed, or a date from a previous week)
  // never remain stuck open.
  const activeDrilldown = useMemo<ReportDrilldownSelection | null>(() => {
    if (report === null || drilldown === null) {
      return null;
    }
    if (drilldown.kind === "category") {
      return report.byCategory.some((row) => row.categoryId === drilldown.categoryId)
        ? drilldown
        : null;
    }
    if (drilldown.kind === "project") {
      return report.byProject.some((row) => row.projectId === drilldown.projectId)
        ? drilldown
        : null;
    }
    if (drilldown.kind === "attribution") {
      return report.byAttribution.some((row) => row.key === drilldown.attributionKey)
        ? drilldown
        : null;
    }
    return report.byDay.some((row) => row.localDate === drilldown.localDate) ? drilldown : null;
  }, [report, drilldown]);

  const drilldownIntervals = useMemo(() => {
    if (report === null || activeDrilldown === null) {
      return [];
    }
    if (activeDrilldown.kind === "category") {
      return filterReportIntervals(report.intervals, { categoryId: activeDrilldown.categoryId });
    }
    if (activeDrilldown.kind === "project") {
      return filterReportIntervals(report.intervals, { projectId: activeDrilldown.projectId });
    }
    if (activeDrilldown.kind === "attribution") {
      return filterReportIntervals(report.intervals, {
        attributionKey: activeDrilldown.attributionKey,
      });
    }
    return filterReportIntervals(report.intervals, { localDate: activeDrilldown.localDate });
  }, [report, activeDrilldown]);

  const drilldownTotalMs = useMemo(
    () => sumReportIntervalsDurationMs(drilldownIntervals),
    [drilldownIntervals],
  );

  const coverageWarnings = useMemo(() => {
    if (report === null) {
      return [];
    }
    const notices: string[] = [];
    if (report.device.watchers.afk === "missing") {
      notices.push(
        "Idle watcher missing for this device. Confirmed active total stays 0m; unconfirmed window intervals are tracked under Unknown coverage.",
      );
    }
    if (report.state === "missing-watcher" || report.device.watchers.window === "missing") {
      notices.push(
        "Window watcher missing for this device. Only idle, unknown, and manual spans can be included.",
      );
    }
    if (report.truncated || report.incompleteRanges.length > 0) {
      const count = report.incompleteRanges.length;
      const hasUncertainAfk = report.incompleteRanges.some((range) => range.watcher === "afk");
      notices.push(
        `Partial coverage: ${String(count)} upstream ActivityWatch read ${count === 1 ? "range was" : "ranges were"} incomplete.${
          hasUncertainAfk
            ? " Uncertain idle periods are excluded from confirmed active totals."
            : ""
        }`,
      );
    }
    if (report.webIncompleteRanges !== undefined && report.webIncompleteRanges.length > 0) {
      const webCount = report.webIncompleteRanges.length;
      notices.push(
        `Partial website attribution: ${String(webCount)} browser web-watcher ${webCount === 1 ? "range was" : "ranges were"} incomplete; affected browser intervals fell back to the browser app.`,
      );
    }
    return notices;
  }, [report]);

  function handleActivateRow(key: string): void {
    if (key === REPORT_OTHER_GROUP_KEY) {
      setOtherExpanded(true);
      return;
    }
    const found = dimensionRows.find((row) => row.key === key);
    if (found?.drilldown === null || found === undefined) {
      return;
    }
    setDrilldown((current) => (current?.key === found.key ? null : found.drilldown));
  }

  function handleSwitchDimension(nextDimension: ReportDimension): void {
    setDimension(nextDimension);
    setOtherExpanded(false);
    setHighlightedKey(null);
    setDrilldown(null);
  }

  const question = DIMENSION_QUESTIONS[dimension];
  const hasOrgFilter =
    report !== null && (report.filter.projectId !== null || report.filter.categoryId !== null);

  function openIntervalWithSnapshot(interval: ReportSourceIntervalV1): void {
    onOpenIntervalInDayView(interval, {
      section,
      insight,
      pages,
      displayMode,
      dimension,
      drilldown: activeDrilldown,
      otherExpanded,
      ringOtherExpanded,
      heatmapBinMinutes,
      heatmapSelectedCellKey,
      focusSettings,
      focusSelectedCellKey,
      focusSelectedDate,
      treemapCategoryFilter,
      treemapSelectedTileKey,
      sankeySelectedId,
      sankeyOtherExpanded,
      graph: graphState,
    });
  }

  return (
    <ReportPages.Provider value={{
      scope: JSON.stringify([report?.device.deviceId, report?.basis, report?.range.start, report?.range.end,
        report?.filter.categoryId, report?.filter.projectId]),
      pages,
      change: (key, page) => setPages((previous) => ({ ...previous, [key]: page })),
    }}>
    <div className={styles.reportsWorkspace} data-testid="reports-workspace">
      <section className={styles.controlsPanel} aria-label="Report range and display controls">
        <div className={styles.controlsTopRow}>
          <div className={styles.controlsGroup}>
            <div className={styles.modeSwitch} role="group" aria-label="Report range">
              <button
                type="button"
                aria-pressed={preset === "week"}
                onClick={() => onChangePreset("week")}
              >
                Selected week
              </button>
              <button
                type="button"
                aria-pressed={preset === "day"}
                onClick={() => onChangePreset("day")}
              >
                Selected day
              </button>
              <button
                type="button"
                aria-pressed={preset === "custom"}
                onClick={() => onChangePreset("custom")}
              >
                Custom range
              </button>
            </div>

            {preset === "custom" && (
              <div className={styles.customDateRow}>
                <div className={styles.fieldGroup}>
                  <label htmlFor={customStartId} className={styles.fieldLabel}>
                    Report from
                  </label>
                  <input
                    id={customStartId}
                    type="date"
                    className={styles.dateInput}
                    value={customStartDate}
                    onChange={(event) => onChangeCustomDates(event.target.value, customEndDate)}
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label htmlFor={customEndId} className={styles.fieldLabel}>
                    Report to
                  </label>
                  <input
                    id={customEndId}
                    type="date"
                    className={styles.dateInput}
                    value={customEndDate}
                    onChange={(event) => onChangeCustomDates(customStartDate, event.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div className={styles.controlsGroup}>
            <div className={styles.modeSwitch} role="group" aria-label="Report presentation">
              <button
                type="button"
                aria-pressed={displayMode === "chart-and-table"}
                onClick={() => setDisplayMode("chart-and-table")}
              >
                Chart + table
              </button>
              <button
                type="button"
                aria-pressed={displayMode === "table-only"}
                onClick={() => setDisplayMode("table-only")}
              >
                Table only
              </button>
            </div>

            {report && <TimeInspector key={`${report.range.start}:${report.range.end}:${report.basis}:${report.revision}`}
              report={report} onOpenDay={openIntervalWithSnapshot} />}
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={report === null}
              onClick={handleExportCsv}
            >
              Export CSV
            </button>
          </div>
        </div>

        <p className={styles.metaText} data-testid="report-range-meta">
          {report !== null
            ? `${formatReportRangeBanner(report)} · Max range: 14 days (336 hours)`
            : "Shared range, device, timezone, basis, and project/category filters · Max range: 14 days (336 hours)"}
        </p>

        {activeCsvNotice !== null && (
          <p
            className={activeCsvNotice.kind === "error" ? styles.errorBanner : styles.metaText}
            role={activeCsvNotice.kind === "error" ? "alert" : "status"}
            data-testid="report-csv-notice"
          >
            {activeCsvNotice.message}
          </p>
        )}
      </section>

      {rangeError !== null && (
        <div className={styles.errorBanner} role="alert" data-testid="report-range-error">
          <span>{rangeError}</span>
        </div>
      )}

      {rangeError === null && reportResource?.status === "loading" && (
        <p className={styles.metaText} role="status">
          Loading report totals…
        </p>
      )}

      {rangeError === null && reportResource?.status === "error" && (
        <div className={styles.errorBanner} role="alert" data-testid="report-load-error">
          <span>{reportResource.error.message}</span>
          <button type="button" className={styles.secondaryButton} onClick={onRetry}>
            Retry report
          </button>
        </div>
      )}

      {rangeError === null && report !== null && (
        <>
          {coverageWarnings.length > 0 && (
            <div
              className={styles.coverageBanner}
              role="status"
              data-testid="report-coverage-warning"
            >
              <div className={styles.coverageBannerCopy}>
                {coverageWarnings.map((warning, idx) => (
                  <p key={idx} className={styles.coverageWarningLine}>
                    {warning}
                  </p>
                ))}
              </div>
              <button type="button" className={styles.secondaryButton} onClick={onRetry}>
                Retry report
              </button>
            </div>
          )}

          <section className={styles.summaryGrid} aria-label="Report totals and coverage">
            <div className={`${styles.summaryCard} ${styles.summaryCardPrimary}`}>
              <div className={styles.summaryLabelRow}>
                <span className={styles.fieldLabel}>
                  {hasOrgFilter ? "Filtered active" : "Total active"}
                </span>
                <span className={styles.basisPill}>
                  {report.basis === "edited" ? "Edited" : "Observed"}
                </span>
              </div>
              <strong className={styles.summaryValue} data-testid="report-filtered-active-total">
                {formatDurationMs(report.totals.filteredActiveMs)}
              </strong>
              <p className={styles.metaText}>
                {hasOrgFilter
                  ? `of ${formatDurationMs(report.totals.totalActiveMs)} total active`
                  : report.basis === "edited"
                    ? `Observed kept ${formatDurationMs(report.totals.observedActiveMs)} · Manual ${formatDurationMs(report.totals.manualEntryMs)}`
                    : "Automatic classification only"}
              </p>
            </div>

            {!phone && <ReportCoverage report={report} onOrganize={() => choose("organize")} />}
          </section>

          <ReportNavigation section={section} onChange={choose} />
          {showing("narrative") && narrative}
          {showing("organize") && <OrganizeSection api={organize} report={report} />}

          {showing("insights") && focus && <ReportInsights
            report={report} focus={focus} selection={insight}
            change={(patch) => setInsight((state) => ({ ...state, ...patch }))}
            showChart={displayMode === "chart-and-table"} load={loadReportSummary} onRefresh={onRetry} onChangeDates={onChangeCustomDates}
            projectMap={projectMap} categoryMap={categoryMap}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("distribution") && <CategoryDistributionRing
            report={report}
            showChart={displayMode === "chart-and-table"}
            onExploreTools={unclassified ? () => {
              handleSwitchDimension("attribution");
              choose("breakdown");
            } : undefined}
            otherExpanded={ringOtherExpanded}
            selectedCategoryKey={
              activeDrilldown?.kind === "category" ? activeDrilldown.key : null
            }
            onChangeOtherExpanded={setRingOtherExpanded}
            onSelectCategory={(categoryId, label, key) => {
              setDimension("categories");
              setDrilldown((current) =>
                current?.key === key
                  ? null
                  : { kind: "category", key, categoryId, label },
              );
            }}
          />}

          {showing("patterns") && <WeeklyCategoryHeatmap
            report={report}
            showChart={displayMode === "chart-and-table"}
            projectMap={projectMap}
            categoryMap={categoryMap}
            binMinutes={heatmapBinMinutes}
            selectedCellKey={heatmapSelectedCellKey}
            onChangeBinMinutes={handleChangeSharedBinMinutes}
            onChangeSelectedCellKey={setHeatmapSelectedCellKey}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("focus") && focus && <FocusAnalysisSection
            focus={focus}
            report={report}
            showChart={displayMode === "chart-and-table"}
            projectMap={projectMap}
            categoryMap={categoryMap}
            binMinutes={heatmapBinMinutes}
            selectedCellKey={focusSelectedCellKey}
            selectedDate={focusSelectedDate}
            onChangeBinMinutes={handleChangeSharedBinMinutes}
            onChangeSettings={setFocusSettings}
            onChangeSelectedCellKey={setFocusSelectedCellKey}
            onChangeSelectedDate={setFocusSelectedDate}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("treemap") && <CategoryTreemapSection
            report={report}
            showChart={displayMode === "chart-and-table"}
            projectMap={projectMap}
            categoryMap={categoryMap}
            focusedCategoryFilterValue={treemapCategoryFilter}
            selectedTileKey={treemapSelectedTileKey}
            onChangeFocusedCategory={setTreemapCategoryFilter}
            onChangeSelectedTileKey={setTreemapSelectedTileKey}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("flow") && <ReportSankeySection
            report={report}
            preset={preset}
            showChart={displayMode === "chart-and-table"}
            projectMap={projectMap}
            categoryMap={categoryMap}
            selectedId={sankeySelectedId}
            otherExpanded={sankeyOtherExpanded}
            onChangeSelectedId={setSankeySelectedId}
            onChangeOtherExpanded={setSankeyOtherExpanded}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("graph") && <ReportGraphSection
            report={report}
            showChart={displayMode === "chart-and-table"}
            projectMap={projectMap}
            categoryMap={categoryMap}
            briefVisitMaxMinutes={focusSettings.briefSwitchMaxMinutes}
            state={graphState}
            onChangeState={setGraphState}
            onOpenIntervalInDayView={openIntervalWithSnapshot}
          />}

          {showing("breakdown") && <section className={styles.sectionPanel} id="breakdown" aria-labelledby={breakdownHeadingId}>
            <div className={styles.sectionHeader}>
              <div>
                <h2 id={breakdownHeadingId} className={styles.sectionTitle}>
                  {question.title}
                </h2>
                <p className={styles.metaText}>{question.subtitle}</p>
              </div>

              <div className={styles.controlsGroup}>
                <div className={styles.modeSwitch} role="tablist" aria-label="Report breakdown dimension">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dimension === "categories"}
                    onClick={() => handleSwitchDimension("categories")}
                  >
                    Categories
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dimension === "projects"}
                    onClick={() => handleSwitchDimension("projects")}
                  >
                    Projects
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dimension === "attribution"}
                    onClick={() => handleSwitchDimension("attribution")}
                  >
                    Apps &amp; sites
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dimension === "days"}
                    onClick={() => handleSwitchDimension("days")}
                  >
                    By day
                  </button>
                </div>

                {canToggleOther && (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setOtherExpanded((current) => !current)}
                  >
                    {otherExpanded
                      ? "Group remaining into Other"
                      : `Expand Other (${String(rawItemCount - 6)} more)`}
                  </button>
                )}
              </div>
            </div>

            {report.totals.filteredActiveMs === 0 ? (
              <div className={styles.emptyState} data-testid="report-empty-state">
                No active intervals match the selected range and filters in{" "}
                {report.basis === "edited" ? "Edited" : "Observed"} view.
              </div>
            ) : (
              <>
                {displayMode === "chart-and-table" && chartItems.length > 0 && (
                  <Suspense
                    fallback={
                      <p className={`${styles.loadingChart} ${styles.chartCanvasHost}`} role="status">
                        Loading chart renderer…
                      </p>
                    }
                  >
                    <LazyEChartsBarPrototype
                      ariaLabel={`${question.title} Bar chart summarizing ${formatDurationMs(report.totals.filteredActiveMs)} of active time.`}
                      items={chartItems}
                      highlightedKey={highlightedKey}
                      selectedKey={activeDrilldown?.key ?? null}
                      onSelectKey={handleActivateRow}
                    />
                  </Suspense>
                )}

                <div className={styles.tableScroll}>
                  <table
                    className={styles.reportTable}
                    aria-label={`${question.title} accessible data table`}
                    data-testid="report-breakdown-table"
                  >
                    <thead>
                      <tr>
                        <th scope="col">
                          {dimension === "categories"
                            ? "Category"
                            : dimension === "projects"
                              ? "Project"
                              : dimension === "attribution"
                                ? "App or site"
                                : "Local day"}
                        </th>
                        <th scope="col">Details</th>
                        <th scope="col">Duration</th>
                        <th scope="col">Share</th>
                        <th scope="col">Supporting intervals</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dimensionRows.map((row) => {
                        const isSelected = activeDrilldown?.key === row.key;
                        return (
                          <tr
                            key={row.key}
                            data-selected={isSelected}
                            onMouseEnter={() => setHighlightedKey(row.key)}
                            onMouseLeave={() =>
                              setHighlightedKey((current) => (current === row.key ? null : current))
                            }
                          >
                            <td>
                              <span className={styles.labelCell}>
                                {row.stackItems !== undefined && row.stackItems.length > 0 ? (
                                  <ToolIconStack items={row.stackItems} />
                                ) : row.iconKind !== undefined ? (
                                  <ToolIcon label={row.label} kind={row.iconKind} size="compact" />
                                ) : (
                                  <span
                                    className={styles.swatch}
                                    style={
                                      { "--row-tone": `var(${row.colorVar})` } as CSSProperties
                                    }
                                    aria-hidden="true"
                                  />
                                )}
                                <strong>{row.label}</strong>
                                {row.kindBadge !== null && (
                                  <span className={styles.kindTag}>{row.kindBadge}</span>
                                )}
                              </span>
                            </td>
                            <td className={styles.metaText}>{row.detail}</td>
                            <td>{formatDurationMs(row.durationMs)}</td>
                            <td>{String(row.percent)}%</td>
                            <td>
                              <button
                                type="button"
                                className={styles.compactButton}
                                aria-pressed={isSelected}
                                onFocus={() => setHighlightedKey(row.key)}
                                onBlur={() =>
                                  setHighlightedKey((current) =>
                                    current === row.key ? null : current,
                                  )
                                }
                                onClick={() => handleActivateRow(row.key)}
                              >
                                {row.isOther
                                  ? "Expand Other"
                                  : isSelected
                                    ? "Hide intervals"
                                    : "Inspect intervals"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>}

          {(showing("breakdown") || (section === "distribution" && activeDrilldown?.kind === "category")) && activeDrilldown !== null && (
            <section
              className={styles.drilldownPanel}
              aria-labelledby={drilldownHeadingId}
              data-testid="report-drilldown-panel"
            >
              <div className={styles.sectionHeader}>
                <div>
                  <h2 id={drilldownHeadingId} className={styles.sectionTitle}>
                    Supporting intervals: {activeDrilldown.label}
                  </h2>
                  <p className={styles.metaText}>
                    {formatDurationMs(drilldownTotalMs)} across {String(drilldownIntervals.length)}{" "}
                    day-sliced {drilldownIntervals.length === 1 ? "interval" : "intervals"} · Window
                    titles, URLs, and notes remain hidden here.
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setDrilldown(null)}
                >
                  Clear selection
                </button>
              </div>

              {drilldownIntervals.length === 0 ? (
                <p className={styles.metaText}>
                  No supporting intervals in this slice match the active filters.
                </p>
              ) : (
                <ReportIntervalsTable
                  pageKey={`breakdown:${activeDrilldown.kind}:${activeDrilldown.key}`}
                  editScope="breakdown"
                  ariaLabel={`Supporting intervals for ${activeDrilldown.label}`}
                  intervals={drilldownIntervals}
                  reportingTimeZone={report.reportingTimeZone}
                  projectMap={projectMap}
                  categoryMap={categoryMap}
                  onOpenIntervalInDayView={openIntervalWithSnapshot}
                />
              )}
            </section>
          )}
          {phone && (
            <section className={styles.summaryGrid} aria-label="Report coverage details">
              <ReportCoverage report={report} onOrganize={() => choose("organize")} />
            </section>
          )}
        </>
      )}
    </div>
    </ReportPages.Provider>
  );
}

function ReportCoverage({
  report,
  onOrganize,
}: {
  readonly report: ReportSummaryResponseV1;
  readonly onOrganize: () => void;
}) {
  return (
    <>
      <div className={styles.summaryCard}>
        <span className={styles.fieldLabel}>
          Unassigned active (missing project or category)
        </span>
        <strong className={styles.summaryValue} data-testid="report-unassigned-total">
          {formatDurationMs(report.totals.unassignedAnyMs)}
        </strong>
        <p className={styles.metaText}>
          Category unassigned {formatDurationMs(report.totals.unassignedCategoryMs)} · Project
          unassigned {formatDurationMs(report.totals.unassignedProjectMs)}
        </p>
        {report.totals.unassignedAnyMs > 0 && (
          <button type="button" className={styles.secondaryButton} onClick={onOrganize}>
            Organize unassigned time
          </button>
        )}
      </div>

      <div className={styles.summaryCard}>
        <span className={styles.fieldLabel}>Unattributed active</span>
        <strong className={styles.summaryValue} data-testid="report-unattributed-total">
          {formatDurationMs(report.totals.unattributedMs)}
        </strong>
        <p className={styles.metaText}>Manual entries or spans with no app or website</p>
      </div>

      <div className={styles.summaryCard}>
        <span className={styles.fieldLabel}>Idle</span>
        <strong className={styles.summaryValue} data-testid="report-idle-total">
          {formatDurationMs(report.totals.idleMs)}
        </strong>
        <p className={styles.metaText}>
          {report.basis === "edited" && report.totals.hiddenMs > 0
            ? `Confirmed idle · Hidden ${formatDurationMs(report.totals.hiddenMs)}`
            : "Confirmed idle coverage"}
        </p>
      </div>

      <div className={`${styles.summaryCard} ${styles.summaryCardUnknown}`}>
        <span className={styles.fieldLabel}>Unknown coverage</span>
        <strong className={styles.summaryValue} data-testid="report-unknown-total">
          {formatDurationMs(report.totals.unknownMs)}
        </strong>
        <p className={styles.metaText}>
          Missing or unconfirmed watcher data is never counted as active time.
        </p>
      </div>
    </>
  );
}

export { UNASSIGNED_FILTER_VALUE };
