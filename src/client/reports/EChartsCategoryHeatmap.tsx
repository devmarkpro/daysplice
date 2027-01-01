import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import {
  formatDurationMs,
  hasMissingCoverage,
  type CategoryHeatmapModel,
  type HeatmapCell,
} from "../../domain/index.ts";
import {
  buildHeatmapTooltipShell,
  buildSharedHeatmapOption,
  buildUnknownDecal,
  useHeatmapHighlight,
  useManagedHeatmap,
} from "./echartsHeatmapShared.ts";
import {
  categoryMarkerInk,
  colorVarForCategoryColor,
  escapeTooltipHtml,
  hexColorWithAlpha,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";

export interface EChartsCategoryHeatmapProps {
  readonly ariaLabel: string;
  readonly model: CategoryHeatmapModel;
  readonly highlightedCellKey: string | null;
  readonly selectedCellKey: string | null;
  readonly onSelectCell: (cell: HeatmapCell) => void;
}

export default function EChartsCategoryHeatmap({
  ariaLabel,
  model,
  highlightedCellKey,
  selectedCellKey,
  onSelectCell,
}: EChartsCategoryHeatmapProps) {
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
      emphasisBorderColor: theme.accentApricot,
      visualMapMax: 1,
      formatTooltipByIndex: (idx) => {
        const cell = model.cells[idx];
        if (cell === undefined) {
          return "";
        }
        const safeSecondary = escapeTooltipHtml(theme.textSecondary);
        const categoryLines =
          cell.categories.length > 0
            ? cell.categories
                .map(
                  (cat) =>
                    `<div>${escapeTooltipHtml(cat.name)}: <strong>${escapeTooltipHtml(formatDurationMs(cat.durationMs))}</strong> (${String(cat.cellPercent)}%)</div>`,
                )
                .join("")
            : `<div style="color:${safeSecondary}">No active category intervals</div>`;
        const mixedLine = cell.isMixed
          ? `<div style="color:${safeSecondary};margin-top:2px">Mixed cell (${String(cell.categories.length)} categories)</div>`
          : "";
        return buildHeatmapTooltipShell({
          cell,
          binMinutes: model.binMinutes,
          reportingTimeZone: model.reportingTimeZone,
          textSecondary: theme.textSecondary,
          dividerColor: theme.dividerQuiet,
          bodyHtml: `${mixedLine}<div style="margin-top:4px">${categoryLines}</div>`,
        });
      },
      seriesData: model.cells.map((cell) => {
        const isSelected = selectedCellKey === cell.cellKey;
        let fillColor = theme.bgInk;
        let markerColor = theme.textPrimary;
        let borderColor = theme.dividerQuiet;
        const hasUnknown = hasMissingCoverage(cell);

        if (cell.status === "active" && cell.dominantCategory !== null) {
          const tokenName = colorVarForCategoryColor(
            cell.dominantCategory.categoryId,
            cell.dominantCategory.color,
          );
          const baseHex = readCssToken(tokenName, theme.accentApricot);
          const opacity = 0.28 + 0.72 * cell.fillRatio;
          fillColor = hexColorWithAlpha(baseHex, opacity);
          if (cell.isMixed) markerColor = categoryMarkerInk(baseHex, opacity, theme);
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

        return {
          value: [cell.slotIndex, cell.dayIndex, cell.activeMs],
          visualMap: false,
          label: {
            show: cell.isMixed,
            formatter: "+",
            color: markerColor,
            fontWeight: 700,
            fontSize: model.binMinutes === 30 ? theme.microFontSize : theme.compactFontSize,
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
