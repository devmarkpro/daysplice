import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import { BarChart, type BarSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  type GridComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  escapeTooltipHtml,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

type PrototypeBarOption = ComposeOption<
  BarSeriesOption | GridComponentOption | TooltipComponentOption
>;

export interface EChartsBarItem {
  readonly key: string;
  readonly label: string;
  readonly fullLabel: string;
  readonly durationMs: number;
  readonly durationLabel: string;
  readonly percent: number;
  readonly colorVar: string;
  readonly detail?: string;
}

export interface EChartsBarPrototypeProps {
  readonly ariaLabel: string;
  readonly items: readonly EChartsBarItem[];
  readonly highlightedKey: string | null;
  readonly selectedKey: string | null;
  readonly onSelectKey: (key: string) => void;
}

export default function EChartsBarPrototype({
  ariaLabel,
  items,
  highlightedKey,
  selectedKey,
  onSelectKey,
}: EChartsBarPrototypeProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onDataIndexClick: (idx) => {
      const clicked = items[idx];
      if (clicked !== undefined) {
        onSelectKey(clicked.key);
      }
    },
    onResize: (chart, host) => {
      const narrow = host.clientWidth > 0 && host.clientWidth < 460;
      chart.setOption({
        grid: {
          left: narrow ? 108 : 152,
          right: narrow ? 92 : 96,
        },
        yAxis: {
          axisLabel: {
            width: narrow ? 96 : 140,
          },
        },
      });
    },
  });

  const palette = useChartPalette();
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const theme = readReportChartTheme();
    const hostWidth = hostRef.current?.clientWidth ?? 0;
    const isNarrow = hostWidth > 0 && hostWidth < 460;

    const option: PrototypeBarOption = {
      animation: !theme.reducedMotion,
      animationDuration: theme.reducedMotion ? 0 : 180,
      backgroundColor: "transparent",
      textStyle: {
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
      },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: theme.surfaceSlate,
        borderColor: theme.edgeStrong,
        borderWidth: 1,
        textStyle: {
          color: theme.textPrimary,
          fontSize: theme.metaFontSize,
        },
        formatter: (params: unknown) => {
          const entry = Array.isArray(params) ? params[0] : params;
          const idx =
            typeof entry === "object" && entry !== null && "dataIndex" in entry
              ? Number((entry as { dataIndex: number }).dataIndex)
              : -1;
          const item = items[idx];
          if (item === undefined) {
            return "";
          }
          const detailLine =
            item.detail !== undefined && item.detail.length > 0
              ? `<div style="color:${theme.textSecondary};margin-top:2px">${escapeTooltipHtml(item.detail)}</div>`
              : "";
          return `<div><strong>${escapeTooltipHtml(item.fullLabel)}</strong><div>${escapeTooltipHtml(item.durationLabel)} (${String(item.percent)}%)</div>${detailLine}</div>`;
        },
      },
      grid: {
        top: 12,
        right: isNarrow ? 92 : 96,
        bottom: 12,
        left: isNarrow ? 108 : 152,
        containLabel: false,
      },
      xAxis: {
        type: "value",
        show: false,
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: items.map((item) => item.label),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: theme.textPrimary,
          fontSize: theme.metaFontSize,
          width: isNarrow ? 96 : 140,
          overflow: "truncate",
          ellipsis: "…",
        },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 22,
          data: items.map((item) => {
            const isSelected = selectedKey === item.key;
            return {
              value: item.durationMs,
              itemStyle: {
                color: readCssToken(item.colorVar, theme.accentApricot),
                borderColor: isSelected ? theme.accentApricot : theme.dividerQuiet,
                borderWidth: isSelected ? 2 : 1,
                borderRadius: [0, 4, 4, 0],
              },
            };
          }),
          emphasis: {
            itemStyle: {
              borderColor: theme.accentApricot,
              borderWidth: 2,
            },
          },
          label: {
            show: true,
            position: "right",
            color: theme.textSecondary,
            fontSize: theme.compactFontSize,
            formatter: (params: { dataIndex: number }) => {
              const item = items[params.dataIndex];
              return item !== undefined ? `${item.durationLabel} · ${String(item.percent)}%` : "";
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
  }, [palette, items, selectedKey, renderFailed, chartRef, hostRef, markRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    if (highlightedKey === null) {
      return;
    }
    const idx = items.findIndex((item) => item.key === highlightedKey);
    if (idx >= 0) {
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: idx });
    }
  }, [highlightedKey, items, renderFailed, chartRef]);

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="report-chart-fallback">
        Canvas chart preview is unavailable in this environment; use the accessible table below to
        inspect totals and open supporting intervals.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.chartCanvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="report-echarts-prototype"
    />
  );
}
