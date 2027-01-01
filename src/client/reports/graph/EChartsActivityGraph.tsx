import { useChartPalette } from "../../appearance/appearance.ts";
import { useEffect, useRef, useState, type RefObject } from "react";
import { GraphChart, type GraphSeriesOption } from "echarts/charts";
import { TooltipComponent, type TooltipComponentOption } from "echarts/components";
import { use as registerECharts, type ComposeOption } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { escapeTooltipHtml, readCssToken, readReportChartTheme } from "../echartsTheme.ts";
import { useManagedECharts } from "../useManagedECharts.ts";
import { computeActivityGraphLayout, type GraphLayoutLink, type GraphPoint } from "./activityGraphLayout.ts";
import type { GraphRenderLink, GraphRenderNode } from "./graphPresentation.ts";
import styles from "./ReportGraph.module.css";

registerECharts([GraphChart, TooltipComponent, CanvasRenderer]);

type ActivityGraphOption = ComposeOption<GraphSeriesOption | TooltipComponentOption>;

const SERIES_ID = "activity-graph";
const WHEEL_ZOOM_SENSITIVITY = 0.0025;
const SCALE_LIMIT = { min: 0.25, max: 8 } as const;
const SHAPES = { tool: "circle", project: "roundRect", category: "diamond" } as const;
const NARROW_HOST_PX = 600;

export interface GraphCanvasControls {
  readonly zoomBy: (factor: number) => void;
  readonly panBy: (dx: number, dy: number) => void;
  readonly fit: () => void;
}

export interface EChartsActivityGraphProps {
  readonly ariaLabel: string;
  readonly nodes: readonly GraphRenderNode[];
  /** Changes whenever the visible nodes or links change, so the layout reruns and the camera refits. */
  readonly layoutKey: string;
  readonly links: readonly GraphRenderLink[];
  readonly layoutLinks: readonly GraphLayoutLink[];
  /** Width divided by height for the layout, fixed per device class so resizes never move nodes. */
  readonly layoutAspect: number;
  readonly controlsRef: RefObject<GraphCanvasControls | null>;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onSelectLink: (linkId: string) => void;
  readonly onRenderFailed?: () => void;
}

interface StoredLayout {
  readonly key: string;
  readonly aspect: number;
  readonly positions: Map<string, GraphPoint>;
}

/**
 * Keeps the last layout and recomputes it only when the visible nodes, links, sizes or frame shape change.
 * Surviving nodes start where they were, so changing a limit keeps the person's bearings.
 * Layout lives in this lazily loaded module so the force simulation only loads with the graph.
 */
function useGraphLayout(
  nodes: readonly GraphRenderNode[],
  links: readonly GraphLayoutLink[],
  layoutKey: string,
  aspect: number,
): ReadonlyMap<string, GraphPoint> {
  const key = `${layoutKey}@${nodes.map((node) => String(node.size)).join(",")}@${String(aspect)}`;
  const [layout, setLayout] = useState<StoredLayout | null>(null);
  if (layout !== null && layout.key === key) {
    return layout.positions;
  }
  // Positions shaped for another frame would stay squeezed, so a new frame shape starts a fresh layout.
  // That matches opening the graph at the new width, because a fresh layout is deterministic.
  const seed = layout !== null && layout.aspect === aspect ? layout.positions : new Map<string, GraphPoint>();
  // Storing information from the previous render: React re-renders right away with the new layout.
  const positions = computeActivityGraphLayout(
    nodes.map((node) => ({ id: node.id, radius: node.size / 2 })),
    links,
    seed,
    aspect,
  );
  setLayout({ key, aspect, positions });
  return positions;
}

function prefersCoarsePointer(): boolean {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function tooltipHtml(title: string, lines: readonly string[], secondary: string): string {
  const body = lines
    .map((line) => `<div style="color:${escapeTooltipHtml(secondary)}">${escapeTooltipHtml(line)}</div>`)
    .join("");
  return `<div><strong>${escapeTooltipHtml(title)}</strong>${body}</div>`;
}

export default function EChartsActivityGraph({
  ariaLabel,
  nodes,
  layoutKey,
  links,
  layoutLinks,
  layoutAspect,
  controlsRef,
  onSelectNode,
  onSelectLink,
  onRenderFailed,
}: EChartsActivityGraphProps) {
  const [narrow, setNarrow] = useState(false);
  const { hostRef, chartRef, renderFailed, markRenderFailed } = useManagedECharts({
    onResize: (_chart, host) => {
      const next = host.clientWidth > 0 && host.clientWidth < NARROW_HOST_PX;
      setNarrow((current) => (current === next ? current : next));
    },
    onChartClick: (params) => {
      if (typeof params !== "object" || params === null) return;
      const typed = params as { readonly dataType?: string; readonly data?: { readonly id?: string } };
      const id = typed.data?.id;
      if (typeof id !== "string") return;
      if (typed.dataType === "edge") onSelectLink(id);
      else if (typed.dataType === "node") onSelectNode(id);
    },
  });
  const palette = useChartPalette();
  const positions = useGraphLayout(nodes, layoutLinks, layoutKey, layoutAspect);
  const appliedLayoutKey = useRef<string | null>(null);
  const latestOption = useRef<ActivityGraphOption | null>(null);
  const selectNodeRef = useRef(onSelectNode);

  useEffect(() => {
    selectNodeRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    if (renderFailed) onRenderFailed?.();
  }, [renderFailed, onRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) return;

    const theme = readReportChartTheme();
    const coarse = prefersCoarsePointer();
    const option: ActivityGraphOption = {
      animation: !theme.reducedMotion,
      animationDurationUpdate: 240,
      backgroundColor: "transparent",
      textStyle: { color: theme.textPrimary, fontFamily: theme.fontSans },
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: theme.surfaceSlate,
        borderColor: theme.edgeStrong,
        borderWidth: 1,
        textStyle: { color: theme.textPrimary, fontSize: theme.metaFontSize },
        formatter: (params: unknown) => {
          const typed = params as { readonly data?: { readonly tooltipTitle?: string; readonly tooltipLines?: readonly string[] } };
          const title = typed.data?.tooltipTitle;
          return title === undefined ? "" : tooltipHtml(title, typed.data?.tooltipLines ?? [], theme.textSecondary);
        },
      },
      series: [
        {
          id: SERIES_ID,
          type: "graph",
          layout: "none",
          // Touch screens pinch to zoom. Elsewhere Ctrl or Command with the wheel zooms, so a plain
          // scroll keeps moving the page instead of getting trapped in the graph.
          roam: coarse ? true : "move",
          scaleLimit: SCALE_LIMIT,
          // Keep the layout's proportions, so distances stay honest and nodes stay round.
          preserveAspect: true,
          // Labels sit below nodes, so leave room for half a label on each side and one line below.
          left: narrow ? 44 : 88,
          right: narrow ? 44 : 88,
          // The zoom controls float over the top edge, so nodes start below them.
          top: 64,
          bottom: 48,
          draggable: false,
          cursor: "pointer",
          labelLayout: { hideOverlap: true },
          emphasis: {
            focus: "adjacency",
            label: { show: true },
            lineStyle: { opacity: 0.9 },
          },
          blur: {
            itemStyle: { opacity: 0.2 },
            lineStyle: { opacity: 0.06 },
            label: { show: false },
          },
          data: nodes.map((node) => ({
            id: node.id,
            name: node.id,
            x: positions.get(node.id)?.x ?? 0,
            y: positions.get(node.id)?.y ?? 0,
            symbol: SHAPES[node.kind],
            symbolSize: node.size,
            tooltipTitle: node.tooltipTitle,
            tooltipLines: node.tooltipLines,
            itemStyle: {
              color: readCssToken(node.colorVar, theme.edgeStrong),
              borderColor: node.selected ? theme.accentApricot : theme.bgInk,
              borderWidth: node.selected ? 3 : 1,
              opacity: node.dimmed ? 0.18 : 1,
            },
            label: {
              show: node.labelVisible,
              position: "bottom" as const,
              distance: 4,
              formatter: node.label,
              color: node.dimmed ? theme.textSecondary : theme.textPrimary,
              fontSize: theme.compactFontSize,
              fontWeight: node.selected ? 600 : 400,
              width: narrow ? 96 : 150,
              overflow: "truncate" as const,
              ellipsis: "…",
              textBorderColor: theme.bgInk,
              textBorderWidth: 3,
            },
          })),
          links: links.map((link) => ({
            id: link.id,
            source: link.sourceId,
            target: link.targetId,
            tooltipTitle: link.tooltipTitle,
            tooltipLines: link.tooltipLines,
            lineStyle: {
              color: link.selected
                ? theme.accentApricot
                : link.colorVar === null
                  ? theme.edgeStrong
                  : readCssToken(link.colorVar, theme.edgeStrong),
              width: link.selected ? link.width + 1.5 : link.width,
              type: link.dashed ? ("dashed" as const) : ("solid" as const),
              opacity: link.dimmed ? 0.05 : link.selected ? 0.95 : link.opacity,
              curveness: 0,
            },
          })),
        },
      ],
    };

    try {
      // Keep the person's pan and zoom while only styles change, and refit after a new layout.
      const refit = appliedLayoutKey.current !== layoutKey;
      chart.setOption(option, { notMerge: refit });
      appliedLayoutKey.current = layoutKey;
      latestOption.current = option;
    } catch {
      markRenderFailed();
    }
  }, [palette, nodes, links, positions, layoutKey, narrow, renderFailed, chartRef, markRenderFailed]);

  useEffect(() => {
    const chart = chartRef.current;
    const host = hostRef.current;
    if (chart === null || host === null || renderFailed) return;

    const roam = (payload: { dx?: number; dy?: number; zoom?: number; originX?: number; originY?: number }) => {
      if (!chart.isDisposed()) chart.dispatchAction({ type: "graphRoam", seriesId: SERIES_ID, ...payload });
    };
    controlsRef.current = {
      zoomBy: (factor) => roam({ zoom: factor, originX: host.clientWidth / 2, originY: host.clientHeight / 2 }),
      panBy: (dx, dy) => roam({ dx, dy }),
      // Re-applying the built option drops the zoom and center that panning stored on the series.
      fit: () => {
        if (latestOption.current !== null && !chart.isDisposed()) {
          chart.setOption(latestOption.current, { notMerge: true });
        }
      },
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      roam({
        zoom: Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY),
        originX: event.clientX - rect.left,
        originY: event.clientY - rect.top,
      });
    };
    host.addEventListener("wheel", onWheel, { passive: false });

    const zr = chart.getZr();
    const onBackgroundClick = (event: { readonly target?: unknown }) => {
      if (event.target === undefined || event.target === null) selectNodeRef.current(null);
    };
    zr.on("click", onBackgroundClick);

    return () => {
      host.removeEventListener("wheel", onWheel);
      if (!chart.isDisposed()) zr.off("click", onBackgroundClick);
      controlsRef.current = null;
    };
  }, [chartRef, hostRef, renderFailed, controlsRef]);

  if (renderFailed) {
    return (
      <p className={styles.fallback} role="status" data-testid="graph-canvas-fallback">
        The graph canvas is unavailable in this environment. The tools and switches tables below
        list the same nodes and links, and selecting a row opens its details.
      </p>
    );
  }

  return (
    <div
      ref={hostRef}
      className={styles.canvasHost}
      role="img"
      aria-label={ariaLabel}
      data-testid="report-graph-canvas"
    />
  );
}

