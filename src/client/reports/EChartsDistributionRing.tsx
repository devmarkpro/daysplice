import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import { PieChart, type PieSeriesOption } from "echarts/charts";
import { TooltipComponent, type TooltipComponentOption } from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import type { CategoryDistributionSlice } from "../../domain/index.ts";
import { formatDurationMs } from "../../domain/index.ts";
import {
  colorVarForCategoryColor,
  escapeTooltipHtml,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([PieChart, TooltipComponent, CanvasRenderer]);

type DistributionRingOption = ComposeOption<PieSeriesOption | TooltipComponentOption>;

export interface EChartsDistributionRingProps {
  readonly ariaLabel: string;
  readonly slices: readonly CategoryDistributionSlice[];
  readonly totalDurationLabel: string;
  readonly basisLabel: string;
  readonly highlightedKey: string | null;
  readonly selectedKey: string | null;
  readonly onSelectSlice: (slice: CategoryDistributionSlice) => void;
}

export default function EChartsDistributionRing({
  ariaLabel,
  slices,
  totalDurationLabel,
  basisLabel,
  highlightedKey,
  selectedKey,
  onSelectSlice,
}: EChartsDistributionRingProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onDataIndexClick: (idx) => {
      const slice = slices[idx];
      if (slice !== undefined) {
        onSelectSlice(slice);
      }
    },
  });

  const palette = useChartPalette();
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const theme = readReportChartTheme();
    const option: DistributionRingOption = {
      animation: !theme.reducedMotion,
      animationDuration: theme.reducedMotion ? 0 : 200,
      backgroundColor: "transparent",
      textStyle: {
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
      },
      tooltip: {
        trigger: "item",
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
          const slice = slices[idx];
          if (slice === undefined) {
            return "";
          }
          const spanText = slice.isOther
            ? `${String(slice.groupedCount)} grouped categories · click to expand`
            : `${String(slice.spanCount)} ${slice.spanCount === 1 ? "span" : "spans"}`;
          return `<div><strong>${escapeTooltipHtml(slice.name)}</strong><div>${escapeTooltipHtml(formatDurationMs(slice.durationMs))} (${String(slice.percent)}%)</div><div style="color:${theme.textSecondary};margin-top:2px">${escapeTooltipHtml(spanText)}</div></div>`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["60%", "84%"],
          center: ["50%", "50%"],
          avoidLabelOverlap: true,
          label: { show: false },
          labelLine: { show: false },
          itemStyle: {
            borderColor: theme.bgInk,
            borderWidth: 2,
          },
          emphasis: {
            scale: !theme.reducedMotion,
            scaleSize: 4,
            itemStyle: {
              borderColor: theme.accentApricot,
              borderWidth: 2,
            },
          },
          data: slices.map((slice) => {
            const colorVar = slice.isOther
              ? "--ds-category-unassigned"
              : colorVarForCategoryColor(slice.categoryId, slice.color);
            const isSelected = selectedKey === slice.key;
            return {
              name: slice.name,
              value: slice.durationMs,
              itemStyle: {
                color: readCssToken(colorVar, theme.accentApricot),
                borderColor: isSelected ? theme.accentApricot : theme.bgInk,
                borderWidth: isSelected ? 3 : 2,
              },
            };
          }),
        },
      ],
    };

    try {
      chart.setOption(option, true);
      chart.resize();
    } catch {
      markRenderFailed();
    }
  }, [palette, slices, selectedKey, renderFailed, chartRef, markRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    if (highlightedKey === null) {
      return;
    }
    const idx = slices.findIndex((slice) => slice.key === highlightedKey);
    if (idx >= 0) {
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: idx });
    }
  }, [highlightedKey, slices, renderFailed, chartRef]);

  if (renderFailed) {
    return (
      <div className={styles.ringFallbackCard} role="status" data-testid="distribution-ring-fallback">
        <strong className={styles.ringCenterValue}>{totalDurationLabel}</strong>
        <span className={styles.metaText}>{basisLabel} · Canvas unavailable; use ranked legend</span>
      </div>
    );
  }

  return (
    <div className={styles.ringStage}>
      <div
        ref={hostRef}
        className={styles.ringCanvasHost}
        role="img"
        aria-label={ariaLabel}
        data-testid="category-distribution-ring-canvas"
      />
      <div className={styles.ringCenterOverlay} aria-hidden="true">
        <strong className={styles.ringCenterValue} data-testid="distribution-ring-total">
          {totalDurationLabel}
        </strong>
        <span className={styles.ringCenterBasis}>{basisLabel}</span>
      </div>
    </div>
  );
}
