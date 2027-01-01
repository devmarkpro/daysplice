import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import { formatDurationMs, hasMissingCoverage, type FocusAnalysisModel, type FocusHeatmapCell } from "../../domain/index.ts";
import {
  buildHeatmapTooltipShell,
  buildSharedHeatmapOption,
  buildUnknownDecal,
  useHeatmapHighlight,
  useManagedHeatmap,
} from "./echartsHeatmapShared.ts";
import {
  escapeTooltipHtml,
  focusColorsForScore,
  readFocusChartScaleTokens,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";

export interface EChartsFocusHeatmapProps {
  readonly ariaLabel: string;
  readonly model: FocusAnalysisModel;
  readonly highlightedCellKey: string | null;
  readonly selectedCellKey: string | null;
  readonly onSelectCell: (cell: FocusHeatmapCell) => void;
}

export default function EChartsFocusHeatmap({
  ariaLabel,
  model,
  highlightedCellKey,
  selectedCellKey,
  onSelectCell,
}: EChartsFocusHeatmapProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed, isNarrowHost } = useManagedHeatmap({
    cells: model.cells,
    onSelectCell,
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
    const isNarrow = isNarrowHost || (hostWidth > 0 && hostWidth < 560);
    const unknownDecal = buildUnknownDecal(theme.edgeStrong);

    const option = buildSharedHeatmapOption({
      theme,
      days: model.days,
      slots: model.slots,
      binMinutes: model.binMinutes,
      reportingTimeZone: model.reportingTimeZone,
      isNarrow,
      emphasisBorderColor: theme.textPrimary,
      visualMapMax: 100,
      formatTooltipByIndex: (idx) => {
        const cell = model.cells[idx];
        if (cell === undefined) {
          return "";
        }
        const safeSecondary = escapeTooltipHtml(theme.textSecondary);
        const scoreLine =
          cell.focusScore !== null && cell.bandLabel !== null
            ? `<div>Focus score: <strong>${String(cell.focusScore)}/100</strong> (${escapeTooltipHtml(cell.bandLabel)})</div>`
            : `<div style="color:${safeSecondary}">Focus score: not computed (${cell.activeMs ? "insufficient context" : "no confirmed active time"})</div>`;
        const contextLine =
          cell.dominantContextLabel !== null
            ? `<div>Dominant context: <strong>${escapeTooltipHtml(cell.dominantContextLabel)}</strong> (${String(cell.dominantContextSharePercent)}% of ${escapeTooltipHtml(formatDurationMs(cell.scoredMs))} scored)</div>`
            : "";
        const transitionsLine =
          cell.scoredMs > 0
            ? `<div style="margin-top:2px">Context changes: <strong>${String(cell.contextChanges)}</strong> · Distractions: <strong>${String(cell.distractions)}</strong></div>`
            : "";
        return buildHeatmapTooltipShell({
          cell,
          binMinutes: model.binMinutes,
          reportingTimeZone: model.reportingTimeZone,
          textSecondary: theme.textSecondary,
          dividerColor: theme.dividerQuiet,
          bodyHtml: `<div style="margin-top:4px">${scoreLine}${contextLine}${transitionsLine}</div>`,
        });
      },
      seriesData: model.cells.map((cell) => {
        const isSelected = selectedCellKey === cell.cellKey;
        let fillColor = theme.bgInk;
        let markerColor = theme.textPrimary;
        let borderColor = theme.dividerQuiet;
        const hasUnknown = hasMissingCoverage(cell);
        const totalTransitions = cell.contextChanges + cell.distractions;

        if (cell.status === "active" && cell.focusScore !== null) {
          const colors = focusColorsForScore(cell.focusScore, scale, theme);
          fillColor = colors.fill;
          markerColor = colors.marker;
          borderColor = totalTransitions > 0 ? theme.textPrimary : theme.bgInk;
        } else if (cell.status === "active") {
          fillColor = theme.dividerQuiet;
          borderColor = theme.surfaceSlate;
        } else if (cell.status === "unknown") {
          fillColor = theme.surfaceSlate;
          borderColor = theme.edgeStrong;
        } else if (cell.status === "idle") {
          fillColor = theme.surfaceSlate;
          borderColor = theme.dividerQuiet;
        }

        if (isSelected) {
          borderColor = theme.textPrimary;
        }

        const showMarker = cell.status === "active" && totalTransitions > 0;
        const useDot = model.binMinutes === 30 || isNarrow;

        return {
          value: [cell.slotIndex, cell.dayIndex, cell.focusScore ?? 0],
          visualMap: false,
          label: {
            show: showMarker,
            formatter: useDot ? "•" : String(totalTransitions),
            color: markerColor,
            fontWeight: 700,
            fontSize: useDot ? theme.microFontSize : theme.compactFontSize,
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
    });

    try {
      chart.setOption(option, true);
      chart.resize();
    } catch {
      markRenderFailed();
    }
  }, [palette, model, selectedCellKey, isNarrowHost, renderFailed, chartRef, hostRef, markRenderFailed]);

  useHeatmapHighlight({
    chartRef, cells: model.cells, highlightedCellKey, renderFailed, palette, selectedCellKey, isNarrowHost,
  });

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="focus-heatmap-fallback">
        Canvas focus heatmap is unavailable in this environment; use the keyboard-accessible focus
        tables below to inspect focus scores, Unknown coverage, and counted transitions.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.heatmapCanvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="focus-heatmap-canvas"
    />
  );
}
