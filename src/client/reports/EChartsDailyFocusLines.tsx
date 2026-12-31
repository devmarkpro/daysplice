import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import { LineChart, type LineSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  type GridComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  formatDurationMs,
  formatShortLocalDateLabel,
  type FocusAnalysisModel,
  type FocusDailySummary,
} from "../../domain/index.ts";
import {
  escapeTooltipHtml,
  readFocusChartScaleTokens,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

type DailyFocusLinesOption = ComposeOption<
  LineSeriesOption | GridComponentOption | TooltipComponentOption
>;

export interface EChartsDailyFocusLinesProps {
  readonly ariaLabel: string;
  readonly model: FocusAnalysisModel;
  readonly highlightedDate: string | null;
  readonly onSelectDate: (localDate: string) => void;
}

function formatDailyTooltipHtml(
  day: FocusDailySummary,
  reportingTimeZone: string,
  textSecondary: string,
  dividerColor: string,
): string {
  const dateLabel = formatShortLocalDateLabel(day.localDate, reportingTimeZone);

  if (day.observationState === "missing") {
    return `<div><strong>${escapeTooltipHtml(dateLabel)}</strong><div style="color:${escapeTooltipHtml(textSecondary)};margin-top:4px">Missing observation (Unknown ${escapeTooltipHtml(formatDurationMs(day.unknownMs))}) — line not bridged</div></div>`;
  }

  if (day.activeMs > 0 && day.scoredMs === 0) {
    return `<div><strong>${escapeTooltipHtml(dateLabel)}</strong><div>Not scored: insufficient context for ${escapeTooltipHtml(formatDurationMs(day.activeMs))} active.</div></div>`;
  }
  const stateNote =
    day.observationState === "empty"
      ? `<div style="color:${escapeTooltipHtml(textSecondary)}">Empty day (0 active time · zero counts)</div>`
      : day.observationState === "partial"
        ? `<div style="color:${escapeTooltipHtml(textSecondary)}">Partial coverage · Unknown ${escapeTooltipHtml(formatDurationMs(day.unknownMs))} kept visible</div>`
        : "";

  const scoreLine =
    day.focusScore !== null && day.bandLabel !== null
      ? `<div>Focus score: <strong>${String(day.focusScore)}/100</strong> (${escapeTooltipHtml(day.bandLabel)}) · ${escapeTooltipHtml(formatDurationMs(day.scoredMs))} scored</div>`
      : "";

  return `<div><strong>${escapeTooltipHtml(dateLabel)}</strong>${stateNote}<div style="margin-top:4px">${scoreLine}<div>Context changes: <strong>${String(day.contextChanges)}</strong></div><div>Distractions: <strong>${String(day.distractions)}</strong></div></div><div style="color:${escapeTooltipHtml(textSecondary)};margin-top:4px;border-top:1px solid ${escapeTooltipHtml(dividerColor)};padding-top:4px">Active ${escapeTooltipHtml(formatDurationMs(day.activeMs))}${day.unknownMs > 0 ? ` · Unknown ${escapeTooltipHtml(formatDurationMs(day.unknownMs))}` : ""}</div></div>`;
}

export default function EChartsDailyFocusLines({
  ariaLabel,
  model,
  highlightedDate,
  onSelectDate,
}: EChartsDailyFocusLinesProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onDataIndexClick: (idx) => {
      const day = model.daily[idx];
      if (day !== undefined) {
        onSelectDate(day.localDate);
      }
    },
    onResize: (chart, host) => {
      const narrow = host.clientWidth > 0 && host.clientWidth < 480;
      chart.setOption({
        grid: { left: narrow ? 38 : 48, right: 16, bottom: narrow ? 38 : 30 },
        xAxis: { axisLabel: { rotate: narrow && model.daily.length > 5 ? 30 : 0 } },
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
    const scale = readFocusChartScaleTokens();
    const hostWidth = hostRef.current?.clientWidth ?? 0;
    const isNarrow = hostWidth > 0 && hostWidth < 480;
    const dayLabels = model.daily.map((day) => {
      const base = formatShortLocalDateLabel(day.localDate, model.reportingTimeZone);
      return day.observationState === "missing" ? `${base} (Unknown)` : base;
    });

    const option: DailyFocusLinesOption = {
      animation: !theme.reducedMotion,
      animationDuration: theme.reducedMotion ? 0 : 180,
      backgroundColor: "transparent",
      textStyle: {
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
      },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: theme.surfaceSlate,
        borderColor: theme.edgeStrong,
        borderWidth: 1,
        textStyle: {
          color: theme.textPrimary,
          fontSize: theme.metaFontSize,
        },
        formatter: (params: unknown) => {
          const first = Array.isArray(params) ? params[0] : params;
          const idx =
            typeof first === "object" && first !== null && "dataIndex" in first
              ? Number((first as { dataIndex: number }).dataIndex)
              : -1;
          const day = model.daily[idx];
          return day !== undefined
            ? formatDailyTooltipHtml(
                day,
                model.reportingTimeZone,
                theme.textSecondary,
                theme.dividerQuiet,
              )
            : "";
        },
      },
      grid: {
        top: 28,
        right: 16,
        bottom: isNarrow ? 38 : 30,
        left: isNarrow ? 38 : 48,
        containLabel: false,
      },
      xAxis: {
        type: "category",
        data: dayLabels,
        axisLine: { lineStyle: { color: theme.dividerQuiet } },
        axisTick: { show: false },
        axisLabel: {
          color: theme.textSecondary,
          fontSize: theme.compactFontSize,
          rotate: isNarrow && model.daily.length > 5 ? 30 : 0,
        },
      },
      yAxis: {
        type: "value",
        name: "Count",
        nameTextStyle: {
          color: theme.textSecondary,
          fontSize: theme.compactFontSize,
        },
        min: 0,
        minInterval: 1,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: theme.textSecondary,
          fontSize: theme.compactFontSize,
        },
        splitLine: { lineStyle: { color: theme.dividerQuiet } },
      },
      series: [
        {
          name: "Context changes",
          type: "line",
          smooth: false,
          connectNulls: false,
          symbol: "circle",
          symbolSize: theme.chartSymbolSize,
          itemStyle: { color: scale.lineContext },
          lineStyle: { color: scale.lineContext, width: 2, type: "solid" },
          data: model.daily.map((day) => day.contextChangesPlot),
        },
        {
          name: "Distractions",
          type: "line",
          smooth: false,
          connectNulls: false,
          symbol: "diamond",
          symbolSize: theme.chartSymbolSizeLg,
          itemStyle: { color: scale.lineDistraction },
          lineStyle: { color: scale.lineDistraction, width: 2, type: "dashed" },
          data: model.daily.map((day) => day.distractionsPlot),
        },
      ],
    };

    try {
      chart.setOption(option, true);
      chart.resize();
    } catch {
      markRenderFailed();
    }
  }, [palette, model, renderFailed, chartRef, hostRef, markRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    chart.dispatchAction({ type: "downplay", seriesIndex: 1 });
    if (highlightedDate === null) {
      return;
    }
    const idx = model.daily.findIndex((day) => day.localDate === highlightedDate);
    if (idx >= 0) {
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: idx });
      chart.dispatchAction({ type: "highlight", seriesIndex: 1, dataIndex: idx });
    }
  }, [palette, highlightedDate, model.daily, renderFailed, chartRef]);

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="focus-lines-fallback">
        Canvas daily comparison chart is unavailable in this environment; use the accessible daily
        table below to inspect context changes, distractions, and Unknown coverage.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.focusLinesCanvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="daily-focus-lines-canvas"
    />
  );
}
