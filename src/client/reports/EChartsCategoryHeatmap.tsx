import { useEffect } from "react";
import { HeatmapChart, type HeatmapSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  type GridComponentOption,
  type TooltipComponentOption,
  type VisualMapComponentOption,
} from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  formatDurationMs,
  formatShortLocalDateLabel,
  type CategoryHeatmapModel,
  type HeatmapBinMinutes,
  type HeatmapCell,
} from "../../domain/index.ts";
import {
  colorVarForCategoryColor,
  escapeTooltipHtml,
  hexColorWithAlpha,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([HeatmapChart, GridComponent, TooltipComponent, VisualMapComponent, CanvasRenderer]);

type CategoryHeatmapOption = ComposeOption<
  HeatmapSeriesOption | GridComponentOption | TooltipComponentOption | VisualMapComponentOption
>;

export interface EChartsCategoryHeatmapProps {
  readonly ariaLabel: string;
  readonly model: CategoryHeatmapModel;
  readonly highlightedCellKey: string | null;
  readonly selectedCellKey: string | null;
  readonly onSelectCell: (cell: HeatmapCell) => void;
}

function formatTooltipHtml(
  cell: HeatmapCell,
  binMinutes: HeatmapBinMinutes,
  reportingTimeZone: string,
  textSecondary: string,
  dividerColor: string,
): string {
  const dateLabel = formatShortLocalDateLabel(cell.localDate, reportingTimeZone);
  const unitName = binMinutes === 60 ? "hour" : "time bin";
  const dstTag = cell.dstSkipped
    ? `<div style="color:${textSecondary}">Skipped local ${unitName} (spring-forward DST)</div>`
    : cell.dstRepeated
      ? `<div style="color:${textSecondary}">Repeated local ${unitName} (fall-back DST · ${escapeTooltipHtml(formatDurationMs(cell.binDurationMs))} bin)</div>`
      : "";

  const categoryLines =
    cell.categories.length > 0
      ? cell.categories
          .map(
            (cat) =>
              `<div>${escapeTooltipHtml(cat.name)}: <strong>${escapeTooltipHtml(formatDurationMs(cat.durationMs))}</strong> (${String(cat.cellPercent)}%)</div>`,
          )
          .join("")
      : `<div style="color:${textSecondary}">No active category intervals</div>`;

  const mixedLine = cell.isMixed
    ? `<div style="color:${textSecondary};margin-top:2px">Mixed cell (${String(cell.categories.length)} categories)</div>`
    : "";

  const coverageParts: string[] = [];
  if (cell.activeMs > 0) {
    coverageParts.push(`Active ${formatDurationMs(cell.activeMs)}`);
  }
  if (cell.idleMs > 0) {
    coverageParts.push(`Idle ${formatDurationMs(cell.idleMs)}`);
  }
  if (cell.unknownMs > 0) {
    coverageParts.push(`Unknown ${formatDurationMs(cell.unknownMs)}`);
  }
  const coverageLine =
    coverageParts.length > 0
      ? `<div style="color:${textSecondary};margin-top:4px;border-top:1px solid ${escapeTooltipHtml(dividerColor)};padding-top:4px">${escapeTooltipHtml(coverageParts.join(" · "))}</div>`
      : `<div style="color:${textSecondary};margin-top:4px">No watcher coverage</div>`;

  return `<div><strong>${escapeTooltipHtml(dateLabel)} · ${escapeTooltipHtml(cell.rangeLabel)}</strong>${dstTag}${mixedLine}<div style="margin-top:4px">${categoryLines}</div>${coverageLine}</div>`;
}

export default function EChartsCategoryHeatmap({
  ariaLabel,
  model,
  highlightedCellKey,
  selectedCellKey,
  onSelectCell,
}: EChartsCategoryHeatmapProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onDataIndexClick: (idx) => {
      const cell = model.cells[idx];
      if (cell !== undefined && cell.status !== "empty") {
        onSelectCell(cell);
      }
    },
    onResize: (chart, host) => {
      const narrow = host.clientWidth > 0 && host.clientWidth < 560;
      const step = model.binMinutes === 30 ? (narrow ? 12 : 4) : narrow ? 6 : 2;
      chart.setOption({
        grid: { left: narrow ? 76 : 96, right: 12 },
        xAxis: {
          axisLabel: {
            interval: (index: number) => index % step === 0,
          },
        },
      });
    },
  });

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const theme = readReportChartTheme();
    const hostWidth = hostRef.current?.clientWidth ?? 0;
    const isNarrow = hostWidth > 0 && hostWidth < 560;
    const tickStep = model.binMinutes === 30 ? (isNarrow ? 12 : 4) : isNarrow ? 6 : 2;
    const dayLabels = model.days.map((d) => formatShortLocalDateLabel(d, model.reportingTimeZone));
    const unknownDecal = {
      symbol: "rect" as const,
      dashArrayX: [1, 0] as [number, number],
      dashArrayY: [2, 4] as [number, number],
      rotation: Math.PI / 4,
      color: theme.edgeStrong,
    };

    const option: CategoryHeatmapOption = {
      animation: !theme.reducedMotion,
      animationDuration: theme.reducedMotion ? 0 : 180,
      backgroundColor: "transparent",
      textStyle: {
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
      },
      // ECharts HeatmapView asserts a visualMap exists in development mode (NODE_ENV !== 'production').
      // Each cell disables visualMap override (`visualMap: false`) so per-category tokens & Unknown decals stay exact.
      visualMap: {
        show: false,
        min: 0,
        max: 1,
        inRange: {
          opacity: [1, 1],
        },
      },
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: theme.surfaceSlate,
        borderColor: theme.edgeStrong,
        borderWidth: 1,
        textStyle: {
          color: theme.textPrimary,
          fontSize: theme.metaFontSize,
        },
        formatter: (params: unknown) => {
          const idx =
            typeof params === "object" && params !== null && "dataIndex" in params
              ? Number((params as { dataIndex: number }).dataIndex)
              : -1;
          const cell = model.cells[idx];
          return cell !== undefined
            ? formatTooltipHtml(
                cell,
                model.binMinutes,
                model.reportingTimeZone,
                theme.textSecondary,
                theme.dividerQuiet,
              )
            : "";
        },
      },
      grid: {
        top: 12,
        right: 12,
        bottom: 28,
        left: isNarrow ? 76 : 96,
        containLabel: false,
      },
      xAxis: {
        type: "category",
        data: model.slots.map((slot) => slot.startLabel),
        axisLine: { lineStyle: { color: theme.dividerQuiet } },
        axisTick: { show: false },
        axisLabel: {
          color: theme.textSecondary,
          fontSize: theme.compactFontSize,
          interval: (index: number) => index % tickStep === 0,
        },
        splitArea: { show: false },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: dayLabels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: theme.textPrimary,
          fontSize: theme.compactFontSize,
        },
        splitArea: { show: false },
      },
      series: [
        {
          type: "heatmap",
          data: model.cells.map((cell) => {
            const isSelected = selectedCellKey === cell.cellKey;
            let fillColor = theme.bgInk;
            let borderColor = theme.dividerQuiet;
            const hasUnknown = cell.unknownMs > 0;

            if (cell.status === "active" && cell.dominantCategory !== null) {
              const tokenName = colorVarForCategoryColor(
                cell.dominantCategory.categoryId,
                cell.dominantCategory.color,
              );
              const baseHex = readCssToken(tokenName, theme.accentApricot);
              fillColor = hexColorWithAlpha(baseHex, 0.28 + 0.72 * cell.fillRatio);
              borderColor = cell.isMixed ? theme.textPrimary : theme.bgInk;
            } else if (cell.status === "unknown") {
              fillColor = theme.surfaceSlate;
              borderColor = theme.edgeStrong;
            } else if (cell.status === "idle") {
              fillColor = theme.surfaceSlate;
              borderColor = theme.dividerQuiet;
            }

            if (isSelected) {
              borderColor = theme.accentApricot;
            }

            // Ensure >= 4.5:1 contrast on '+' markers even on low-fill (darker) active cells
            const lowFill = cell.fillRatio < 0.45;

            return {
              value: [cell.slotIndex, cell.dayIndex, cell.activeMs],
              visualMap: false,
              label: {
                show: cell.isMixed,
                formatter: "+",
                color: lowFill ? theme.textPrimary : theme.bgInk,
                textBorderColor: lowFill ? theme.bgInk : "transparent",
                textBorderWidth: lowFill ? 1 : 0,
                fontWeight: 700,
                fontSize: model.binMinutes === 30 ? Math.max(9, theme.compactFontSize - 2) : theme.compactFontSize,
              },
              itemStyle: {
                color: fillColor,
                borderColor,
                borderWidth: isSelected ? 2 : 1,
                borderRadius: 2,
                ...(hasUnknown ? { decal: unknownDecal } : {}),
              },
            };
          }),
          emphasis: {
            itemStyle: {
              borderColor: theme.accentApricot,
              borderWidth: 2,
            },
          },
        },
      ],
    };

    try {
      chart.setOption(option, true);
      chart.resize();
    } catch {
      markRenderFailed();
    }
  }, [model, selectedCellKey, renderFailed, chartRef, hostRef, markRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    if (highlightedCellKey === null) {
      return;
    }
    const idx = model.cells.findIndex((cell) => cell.cellKey === highlightedCellKey);
    if (idx >= 0) {
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: idx });
    }
  }, [highlightedCellKey, model.cells, renderFailed, chartRef]);

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="heatmap-chart-fallback">
        Canvas heatmap is unavailable in this environment; use the keyboard-accessible time-bin
        table below to inspect mixed cells, coverage, and supporting intervals.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.heatmapCanvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="weekly-category-heatmap-canvas"
    />
  );
}
