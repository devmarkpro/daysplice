import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect } from "react";
import { TreemapChart, type TreemapSeriesOption } from "echarts/charts";
import { TooltipComponent, type TooltipComponentOption } from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  formatDurationMs,
  type CategoryTreemapModel,
  type CategoryTreemapNode,
  type CategoryTreemapTile,
} from "../../domain/index.ts";
import {
  colorVarForCategoryColor,
  escapeTooltipHtml,
  fillVarForCategoryColor,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([TreemapChart, TooltipComponent, CanvasRenderer]);

type CategoryTreemapOption = ComposeOption<TreemapSeriesOption | TooltipComponentOption>;

interface TreemapClickPayload {
  readonly nodeKind: "category" | "leaf" | "other";
  readonly categoryFilterValue: string;
  readonly tileKey: string | null;
  readonly name: string;
  readonly durationMs: number;
  readonly shareOfCategoryPercent: number;
  readonly shareOfTotalPercent: number;
  readonly kindLabel: string;
  readonly viaLabel: string | null;
  readonly groupedCount: number;
}

export interface EChartsCategoryTreemapProps {
  readonly ariaLabel: string;
  readonly model: CategoryTreemapModel;
  readonly selectedTileKey: string | null;
  readonly onSelectCategory: (category: CategoryTreemapNode) => void;
  readonly onSelectTile: (tile: CategoryTreemapTile) => void;
  readonly onRenderFailed?: () => void;
}

function formatKindLabel(tile: CategoryTreemapTile): string {
  if (tile.isOther) {
    return `Grouped small tools (${String(tile.groupedCount)})`;
  }
  if (tile.attributionKind === "site") {
    return "Website";
  }
  if (tile.attributionKind === "app") {
    return "Application";
  }
  return "Unattributed (manual entry)";
}

function isTreemapClickPayload(value: unknown): value is TreemapClickPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodeKind" in value &&
    "categoryFilterValue" in value
  );
}

export default function EChartsCategoryTreemap({
  ariaLabel,
  model,
  selectedTileKey,
  onSelectCategory,
  onSelectTile,
  onRenderFailed,
}: EChartsCategoryTreemapProps) {
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onChartClick: (params) => {
      const rawData =
        typeof params === "object" && params !== null && "data" in params
          ? (params as { data?: unknown }).data
          : undefined;
      if (!isTreemapClickPayload(rawData)) {
        return;
      }
      const cat = model.visibleCategories.find(
        (c) => c.filterValue === rawData.categoryFilterValue,
      );
      if (cat === undefined) {
        return;
      }
      if (rawData.nodeKind === "category" || rawData.tileKey === null) {
        onSelectCategory(cat);
        return;
      }
      const tile = cat.visibleChildren.find((ch) => ch.tileKey === rawData.tileKey);
      if (tile !== undefined) {
        onSelectTile(tile);
      }
    },
  });

  useEffect(() => {
    if (renderFailed) {
      onRenderFailed?.();
    }
  }, [renderFailed, onRenderFailed]);

  const palette = useChartPalette();
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const theme = readReportChartTheme();

    const treeData = model.visibleCategories.map((cat) => {
      const toneHex = readCssToken(
        colorVarForCategoryColor(cat.categoryId, cat.color),
        theme.edgeStrong,
      );
      const fillHex = readCssToken(
        fillVarForCategoryColor(cat.categoryId, cat.color),
        theme.surfaceSlate,
      );

      const categoryPayload: TreemapClickPayload = {
        nodeKind: "category",
        categoryFilterValue: cat.filterValue,
        tileKey: null,
        name: cat.name,
        durationMs: cat.durationMs,
        shareOfCategoryPercent: 100,
        shareOfTotalPercent: cat.shareOfTotalPercent,
        kindLabel: "Category",
        viaLabel: null,
        groupedCount: cat.otherGroup?.groupedCount ?? 0,
      };

      const isCategorySelected = selectedTileKey === `cat:${cat.filterValue}`;
      return {
        ...categoryPayload,
        id: `cat:${cat.filterValue}`,
        value: cat.durationMs,
        itemStyle: {
          color: theme.surfaceSlate,
          borderColor: isCategorySelected ? theme.accentApricot : toneHex,
          borderWidth: 2,
          gapWidth: 2,
        },
        upperLabel: {
          show: true,
          height: theme.treemapHeaderHeight,
          color: theme.textPrimary,
          backgroundColor: theme.surfaceSlate,
          fontSize: theme.compactFontSize,
          fontWeight: 600,
          padding: [Math.round(theme.treemapLabelPadY / 2), theme.treemapLabelPadX],
          overflow: "truncate" as const,
          ellipsis: "…",
          formatter: () =>
            `${cat.name} · ${formatDurationMs(cat.durationMs)} (${String(cat.shareOfTotalPercent)}%)`,
        },
        children: cat.visibleChildren.map((tile) => {
          const isSelected = selectedTileKey === tile.tileKey;
          const tilePayload: TreemapClickPayload = {
            nodeKind: tile.isOther ? "other" : "leaf",
            categoryFilterValue: cat.filterValue,
            tileKey: tile.tileKey,
            name: tile.label,
            durationMs: tile.durationMs,
            shareOfCategoryPercent: tile.shareOfCategoryPercent,
            shareOfTotalPercent: tile.shareOfTotalPercent,
            kindLabel: formatKindLabel(tile),
            viaLabel:
              !tile.isOther && tile.viaApps.length > 0 ? `via ${tile.viaApps.join(", ")}` : null,
            groupedCount: tile.isOther ? tile.groupedCount : 0,
          };

          return {
            ...tilePayload,
            id: tile.tileKey,
            value: tile.durationMs,
            itemStyle: {
              // Reserve diagonal hatch strictly for Unknown coverage; use quiet ink + dashed border for grouped Other
              color: tile.isOther ? theme.bgInk : fillHex,
              borderColor: isSelected ? theme.accentApricot : toneHex,
              borderWidth: isSelected ? 2 : 1,
              borderType: tile.isOther ? ("dashed" as const) : ("solid" as const),
            },
            label: {
              show: true,
              position: "insideTopLeft" as const,
              color: theme.textPrimary,
              fontSize: theme.compactFontSize,
              lineHeight: theme.treemapLabelLineHeight,
              padding: [theme.treemapLabelPadY, theme.treemapLabelPadX],
              overflow: "truncate" as const,
              ellipsis: "…",
              formatter: () => `${tile.label}\n${formatDurationMs(tile.durationMs)}`,
            },
          };
        }),
      };
    });

    const option: CategoryTreemapOption = {
      animation: !theme.reducedMotion,
      animationDuration: theme.reducedMotion ? 0 : 180,
      backgroundColor: "transparent",
      textStyle: {
        color: theme.textPrimary,
        fontFamily: theme.fontSans,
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
          const data =
            typeof params === "object" && params !== null && "data" in params
              ? (params as { data?: unknown }).data
              : undefined;
          if (!isTreemapClickPayload(data)) {
            return "";
          }
          const safeSecondary = escapeTooltipHtml(theme.textSecondary);
          const viaLine =
            data.viaLabel !== null
              ? `<div style="color:${safeSecondary}">${escapeTooltipHtml(data.viaLabel)}</div>`
              : "";
          const shareLine =
            data.nodeKind === "category"
              ? `<div>${escapeTooltipHtml(formatDurationMs(data.durationMs))} · <strong>${String(data.shareOfTotalPercent)}%</strong> of filtered active</div>`
              : `<div>${escapeTooltipHtml(formatDurationMs(data.durationMs))} · <strong>${String(data.shareOfCategoryPercent)}%</strong> of category · ${String(data.shareOfTotalPercent)}% of total</div>`;
          const actionHint =
            data.nodeKind === "other"
              ? `<div style="color:${safeSecondary};margin-top:4px">Click to expand ${String(data.groupedCount)} grouped tools into a sorted list</div>`
              : `<div style="color:${safeSecondary};margin-top:4px">Click to inspect supporting intervals</div>`;
          return `<div><strong>${escapeTooltipHtml(data.name)}</strong><div style="color:${safeSecondary}">${escapeTooltipHtml(data.kindLabel)}</div>${viaLine}<div style="margin-top:4px">${shareLine}</div>${actionHint}</div>`;
        },
      },
      series: [
        {
          type: "treemap",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          // Domain buildCategoryTreemap handles tiny-tile grouping deterministically; never drop visible tiles on canvas
          visibleMin: 0,
          childrenVisibleMin: 0,
          levels: [
            {
              itemStyle: {
                borderColor: theme.bgInk,
                borderWidth: 2,
                gapWidth: 4,
              },
            },
            {
              itemStyle: {
                borderWidth: 2,
                gapWidth: 2,
              },
            },
          ],
          data: treeData,
        },
      ],
    };

    try {
      chart.setOption(option, true);
      chart.resize();
    } catch {
      markRenderFailed();
    }
  }, [palette, model, selectedTileKey, renderFailed, chartRef, markRenderFailed]);

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="treemap-chart-fallback">
        Canvas treemap is unavailable in this environment; use the keyboard-accessible nested
        category-and-tool table below to compare durations, expand grouped small tools, and inspect
        supporting intervals.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.treemapCanvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="category-treemap-canvas"
    />
  );
}
