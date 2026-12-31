import { useChartPalette } from "../appearance/appearance.ts";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { SankeyChart, type SankeySeriesOption } from "echarts/charts";
import { TooltipComponent, type TooltipComponentOption } from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import {
  computeSankeyHighlightSet,
  formatDurationMs,
  SANKEY_ROOT_NODE_ID,
  type ReportSankeyModel,
} from "../../domain/index.ts";
import {
  colorVarForCategoryColor,
  escapeTooltipHtml,
  hexColorWithAlpha,
  readCssPxToken,
  readCssToken,
  readReportChartTheme,
} from "./echartsTheme.ts";
import styles from "./ReportsWorkspace.module.css";
import { useManagedECharts } from "./useManagedECharts.ts";

registerECharts([SankeyChart, TooltipComponent, CanvasRenderer]);

type ReportSankeyOption = ComposeOption<SankeySeriesOption | TooltipComponentOption>;

export interface EChartsSankeyFlowProps {
  readonly ariaLabel: string;
  readonly model: ReportSankeyModel;
  readonly selectedId: string | null;
  readonly hoveredId: string | null;
  readonly onSelectId: (id: string | null) => void;
  readonly onRenderFailed?: () => void;
}

export default function EChartsSankeyFlow({
  ariaLabel,
  model,
  selectedId,
  hoveredId,
  onSelectId,
  onRenderFailed,
}: EChartsSankeyFlowProps) {
  const [isNarrowHost, setIsNarrowHost] = useState(false);

  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onChartClick: (params) => {
      if (typeof params !== "object" || params === null) {
        return;
      }
      const typed = params as {
        readonly dataType?: string;
        readonly data?: { readonly name?: string; readonly linkId?: string };
      };
      if (typed.dataType === "edge" && typeof typed.data?.linkId === "string") {
        onSelectId(selectedId === typed.data.linkId ? null : typed.data.linkId);
        return;
      }
      if (typed.dataType === "node" && typeof typed.data?.name === "string") {
        const nodeId = typed.data.name;
        if (nodeId === SANKEY_ROOT_NODE_ID) {
          onSelectId(null);
          return;
        }
        onSelectId(selectedId === nodeId ? null : nodeId);
      }
    },
    onResize: (_chart, host) => {
      const narrow = host.clientWidth > 0 && host.clientWidth < 600;
      setIsNarrowHost((prev) => (prev === narrow ? prev : narrow));
    },
  });

  useEffect(() => {
    if (renderFailed) {
      onRenderFailed?.();
    }
  }, [renderFailed, onRenderFailed]);

  const activeHighlightId = hoveredId ?? selectedId;
  const maxRows = Math.max(model.categoryNodes.length, model.toolNodes.length, 4);
  const dynamicHeightPx = useMemo(() => {
    const minHeight = readCssPxToken("--ds-report-sankey-height", 360);
    const rowHeight = readCssPxToken("--ds-sankey-row-height", 34);
    return Math.max(minHeight, Math.min(1400, maxRows * rowHeight + 48));
  }, [maxRows]);

  const palette = useChartPalette();
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const theme = readReportChartTheme();
    const hostWidth = hostRef.current?.clientWidth ?? 0;
    const isNarrow = isNarrowHost || (hostWidth > 0 && hostWidth < 600);
    const rightLabelMaxWidth = isNarrow
      ? theme.sankeyLabelMaxWidthNarrow
      : theme.sankeyLabelMaxWidth;
    const innerSpan = Math.max(120, (hostWidth > 0 ? hostWidth : 720) - rightLabelMaxWidth - 48);
    const midLabelMaxWidth = Math.max(54, Math.min(rightLabelMaxWidth, Math.floor(innerSpan / 2) - 22));
    const highlightSet = computeSankeyHighlightSet(model, activeHighlightId);
    const labelBadgeBg = hexColorWithAlpha(theme.bgInk, 0.86);

    const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
    const linkById = new Map(model.links.map((l) => [l.id, l]));

    const option: ReportSankeyOption = {
      // Disable Sankey series clip-rect reveal animation: ECharts SankeyView.render clips mainGroup
      // to node/edge bounding rect during reveal animation, which can hide right-column labels.
      animation: false,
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
          if (typeof params !== "object" || params === null) {
            return "";
          }
          const typed = params as {
            readonly dataType?: string;
            readonly data?: { readonly name?: string; readonly linkId?: string };
          };
          const safeSecondary = escapeTooltipHtml(theme.textSecondary);

          if (typed.dataType === "edge" && typeof typed.data?.linkId === "string") {
            const link = linkById.get(typed.data.linkId);
            if (link === undefined) {
              return "";
            }
            const viaLine =
              link.viaApps.length > 0
                ? `<div style="color:${safeSecondary}">via ${escapeTooltipHtml(link.viaApps.join(", "))}</div>`
                : "";
            return `<div><strong>${escapeTooltipHtml(link.sourceLabel)} → ${escapeTooltipHtml(link.targetLabel)}</strong>${viaLine}<div style="margin-top:4px"><strong>${escapeTooltipHtml(formatDurationMs(link.durationMs))}</strong> · ${String(link.shareOfCategoryPercent)}% of ${escapeTooltipHtml(link.categoryName)} · ${String(link.shareOfTotalPercent)}% of total</div><div style="color:${safeSecondary};margin-top:4px">Click to highlight path and inspect intervals</div></div>`;
          }

          if (typed.dataType === "node" && typeof typed.data?.name === "string") {
            const node = nodeById.get(typed.data.name);
            if (node === undefined) {
              return "";
            }
            const viaLine =
              node.viaApps.length > 0
                ? `<div style="color:${safeSecondary}">via ${escapeTooltipHtml(node.viaApps.join(", "))}</div>`
                : "";
            const kindText =
              node.kind === "range"
                ? "Report range total"
                : node.kind === "category"
                  ? "Category"
                  : node.kind === "other"
                    ? `Grouped tail (${String(node.groupedCount)} tools)`
                    : node.attributionKind === "site"
                      ? "Website"
                      : node.attributionKind === "unattributed"
                        ? "Unattributed (manual entry)"
                        : "Application";
            return `<div><strong>${escapeTooltipHtml(node.label)}</strong><div style="color:${safeSecondary}">${escapeTooltipHtml(kindText)}</div>${viaLine}<div style="margin-top:4px"><strong>${escapeTooltipHtml(formatDurationMs(node.durationMs))}</strong> · ${String(node.shareOfTotalPercent)}% of filtered active</div></div>`;
          }
          return "";
        },
      },
      series: [
        {
          type: "sankey",
          left: 12,
          right: rightLabelMaxWidth + 18,
          top: 12,
          bottom: 12,
          nodeWidth: theme.sankeyNodeWidth,
          nodeGap: theme.sankeyNodeGap,
          draggable: false,
          layoutIterations: 0,
          labelLayout: {
            hideOverlap: true,
          },
          emphasis: {
            focus: "adjacency",
          },
          data: model.nodes.map((node) => {
            const isActive = highlightSet === null || highlightSet.activeNodeIds.has(node.id);
            const isSelected = selectedId === node.id;
            const nodeColor =
              node.kind === "category"
                ? readCssToken(
                    colorVarForCategoryColor(node.categoryId, node.color),
                    theme.edgeStrong,
                  )
                : node.kind === "range"
                  ? theme.accentApricot
                  : theme.edgeStrong;

            const compactText =
              isNarrow && node.column < 2
                ? `${node.label} ${formatDurationMs(node.durationMs)}`
                : `${node.label} · ${formatDurationMs(node.durationMs)} (${String(node.shareOfTotalPercent)}%)`;

            return {
              name: node.id,
              depth: node.column,
              itemStyle: {
                color: nodeColor,
                borderColor: isSelected
                  ? theme.accentApricot
                  : node.kind === "other"
                    ? theme.textPrimary
                    : theme.bgInk,
                borderWidth: isSelected ? 2 : 1,
                borderType: node.kind === "other" ? ("dashed" as const) : ("solid" as const),
                opacity: isActive ? 1 : 0.7,
              },
              label: {
                show: true,
                position: "right" as const,
                color: isActive ? theme.textPrimary : theme.textSecondary,
                backgroundColor: node.column < 2 ? labelBadgeBg : "transparent",
                borderRadius: node.column < 2 ? theme.radiusSwatch : 0,
                padding: node.column < 2 ? [theme.spaceHalf, theme.space1] : 0,
                fontSize: theme.compactFontSize,
                fontWeight: isSelected || node.kind === "range" ? 600 : 400,
                width: node.column < 2 ? midLabelMaxWidth : rightLabelMaxWidth,
                overflow: "truncate" as const,
                ellipsis: "…",
                formatter: () => compactText,
              },
            };
          }),
          links: model.links.map((link) => {
            const isActive = highlightSet === null || highlightSet.activeLinkIds.has(link.id);
            const linkColor = readCssToken(
              colorVarForCategoryColor(link.categoryId, link.categoryColor),
              theme.edgeStrong,
            );
            return {
              linkId: link.id,
              source: link.sourceId,
              target: link.targetId,
              value: link.durationMs,
              lineStyle: {
                color: linkColor,
                curveness: 0.45,
                opacity: highlightSet === null ? 0.52 : isActive ? 0.88 : 0.25,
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
  }, [
    palette,
    model,
    selectedId,
    activeHighlightId,
    isNarrowHost,
    dynamicHeightPx,
    renderFailed,
    chartRef,
    hostRef,
    markRenderFailed,
  ]);

  if (renderFailed) {
    return (
      <p className={styles.chartFallbackNote} role="status" data-testid="sankey-chart-fallback">
        Canvas Sankey flow is unavailable in this environment; use the keyboard-accessible flow
        table below to highlight paths, expand grouped tools, and inspect supporting intervals.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.sankeyCanvasHost}
      style={{ "--sankey-height": `${String(dynamicHeightPx)}px` } as CSSProperties}
      role="img"
      aria-label={ariaLabel}
      data-testid="report-sankey-canvas"
    />
  );
}
