import { useEffect, useState, type RefObject } from "react";
import { HeatmapChart, type HeatmapSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  type GridComponentOption,
  type TooltipComponentOption,
  type VisualMapComponentOption,
} from "echarts/components";
import { use as registerECharts, type ComposeOption, type EChartsType } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  formatDurationMs,
  formatShortLocalDateLabel,
  type HeatmapBinMinutes,
  type HeatmapTimeSlot,
} from "../../domain/index.ts";
import { escapeTooltipHtml, type ReportChartThemeTokens } from "./echartsTheme.ts";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([HeatmapChart, GridComponent, TooltipComponent, VisualMapComponent, CanvasRenderer]);

export type SharedHeatmapOption = ComposeOption<
  HeatmapSeriesOption | GridComponentOption | TooltipComponentOption | VisualMapComponentOption
>;

export interface SharedHeatmapCellBase {
  readonly cellKey: string;
  readonly localDate: string;
  readonly rangeLabel: string;
  readonly binDurationMs: number;
  readonly dstSkipped: boolean;
  readonly dstRepeated: boolean;
  readonly activeMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly status: "active" | "unknown" | "idle" | "empty";
}

export function buildUnknownDecal(edgeStrong: string) {
  return {
    symbol: "rect" as const,
    dashArrayX: [1, 0] as [number, number],
    dashArrayY: [2, 4] as [number, number],
    rotation: Math.PI / 4,
    color: edgeStrong,
  };
}

export function buildHeatmapTooltipShell(input: {
  readonly cell: SharedHeatmapCellBase;
  readonly binMinutes: HeatmapBinMinutes;
  readonly reportingTimeZone: string;
  readonly textSecondary: string;
  readonly dividerColor: string;
  readonly bodyHtml: string;
}): string {
  const { cell, binMinutes, reportingTimeZone, textSecondary, dividerColor, bodyHtml } = input;
  const dateLabel = formatShortLocalDateLabel(cell.localDate, reportingTimeZone);
  const unitName = binMinutes === 60 ? "hour" : "time bin";
  const safeSecondary = escapeTooltipHtml(textSecondary);

  const dstTag = cell.dstSkipped
    ? `<div style="color:${safeSecondary}">Skipped local ${unitName} (spring-forward DST)</div>`
    : cell.dstRepeated
      ? `<div style="color:${safeSecondary}">Repeated local ${unitName} (fall-back DST · ${escapeTooltipHtml(formatDurationMs(cell.binDurationMs))} bin)</div>`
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
      ? `<div style="color:${safeSecondary};margin-top:4px;border-top:1px solid ${escapeTooltipHtml(dividerColor)};padding-top:4px">${escapeTooltipHtml(coverageParts.join(" · "))}</div>`
      : `<div style="color:${safeSecondary};margin-top:4px">No watcher coverage</div>`;

  return `<div><strong>${escapeTooltipHtml(dateLabel)} · ${escapeTooltipHtml(cell.rangeLabel)}</strong>${dstTag}${bodyHtml}${coverageLine}</div>`;
}

export function buildSharedHeatmapOption(input: {
  readonly theme: ReportChartThemeTokens;
  readonly days: readonly string[];
  readonly slots: readonly HeatmapTimeSlot[];
  readonly binMinutes: HeatmapBinMinutes;
  readonly reportingTimeZone: string;
  readonly isNarrow: boolean;
  readonly emphasisBorderColor: string;
  readonly visualMapMax: number;
  readonly formatTooltipByIndex: (idx: number) => string;
  readonly seriesData: NonNullable<HeatmapSeriesOption["data"]>;
}): SharedHeatmapOption {
  const { theme, days, slots, binMinutes, reportingTimeZone, isNarrow } = input;
  const tickStep = binMinutes === 30 ? (isNarrow ? 12 : 4) : isNarrow ? 6 : 2;
  const dayLabels = days.map((d) => formatShortLocalDateLabel(d, reportingTimeZone));

  return {
    animation: !theme.reducedMotion,
    animationDuration: theme.reducedMotion ? 0 : 180,
    backgroundColor: "transparent",
    textStyle: {
      color: theme.textPrimary,
      fontFamily: theme.fontSans,
    },
    // Hidden non-overriding visualMap satisfies ECharts HeatmapView dev-mode assertion while
    // per-item `visualMap: false` preserves exact CSS-token colors and Unknown hatch decals.
    visualMap: {
      show: false,
      min: 0,
      max: input.visualMapMax,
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
        return idx >= 0 ? input.formatTooltipByIndex(idx) : "";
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
      data: slots.map((slot) => slot.startLabel),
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
        data: input.seriesData,
        emphasis: {
          itemStyle: {
            borderColor: input.emphasisBorderColor,
            borderWidth: 2,
          },
        },
      },
    ],
  };
}

export function useManagedHeatmap<TCell extends SharedHeatmapCellBase>(input: {
  readonly cells: readonly TCell[];
  readonly onSelectCell: (cell: TCell) => void;
}): {
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly chartRef: RefObject<EChartsType | null>;
  readonly renderFailed: boolean;
  readonly markRenderFailed: () => void;
  readonly isNarrowHost: boolean;
} {
  const [isNarrowHost, setIsNarrowHost] = useState(false);

  const managed = useManagedECharts({
    onDataIndexClick: (idx) => {
      const cell = input.cells[idx];
      if (cell !== undefined && cell.status !== "empty") {
        input.onSelectCell(cell);
      }
    },
    onResize: (_chart, host) => {
      const narrow = host.clientWidth > 0 && host.clientWidth < 560;
      setIsNarrowHost((prev) => (prev === narrow ? prev : narrow));
    },
  });

  return {
    ...managed,
    isNarrowHost,
  };
}

// Register after the render effect: setOption replaces the cells and their emphasis.
export function useHeatmapHighlight({ chartRef, cells, highlightedCellKey, renderFailed, palette, selectedCellKey, isNarrowHost }: {
  readonly chartRef: RefObject<EChartsType | null>;
  readonly cells: readonly SharedHeatmapCellBase[];
  readonly highlightedCellKey: string | null;
  readonly renderFailed: boolean;
  readonly palette: string;
  readonly selectedCellKey: string | null;
  readonly isNarrowHost: boolean;
}) {
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    if (highlightedCellKey === null) {
      return;
    }
    const idx = cells.findIndex((cell) => cell.cellKey === highlightedCellKey);
    if (idx >= 0) {
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: idx });
    }
  }, [highlightedCellKey, cells, renderFailed, chartRef, palette, selectedCellKey, isNarrowHost]);
}
