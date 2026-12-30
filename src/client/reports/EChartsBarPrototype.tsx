import { useEffect, useRef, useState } from "react";
import { BarChart, type BarSeriesOption } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  type GridComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { init, use as registerECharts, type ComposeOption, type EChartsType } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import styles from "./ReportsWorkspace.module.css";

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

function readCssToken(name: string, fallback: string): string {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value.length > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function readCssPxToken(name: string, fallbackPx: number): number {
  const parsed = Number.parseFloat(readCssToken(name, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackPx;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;
  } catch {
    return false;
  }
}

function isCanvas2dAvailable(): boolean {
  try {
    const probe = document.createElement("canvas");
    return typeof probe.getContext === "function" && probe.getContext("2d") !== null;
  } catch {
    return false;
  }
}

export default function EChartsBarPrototype({
  ariaLabel,
  items,
  highlightedKey,
  selectedKey,
  onSelectKey,
}: EChartsBarPrototypeProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const onSelectRef = useRef(onSelectKey);
  const itemsRef = useRef(items);
  const [renderFailed, setRenderFailed] = useState(() => !isCanvas2dAvailable());

  useEffect(() => {
    onSelectRef.current = onSelectKey;
  }, [onSelectKey]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Initialize ECharts instance once per mount and dispose cleanly
  useEffect(() => {
    if (renderFailed) {
      return;
    }
    const host = hostRef.current;
    if (host === null) {
      return;
    }
    let chart: EChartsType;
    try {
      chart = init(host, undefined, { renderer: "canvas" });
    } catch {
      queueMicrotask(() => setRenderFailed(true));
      return;
    }
    chartRef.current = chart;

    const handleClick = (params: { dataIndex?: number }): void => {
      const idx = params.dataIndex;
      if (idx === undefined) {
        return;
      }
      const clicked = itemsRef.current[idx];
      if (clicked !== undefined) {
        onSelectRef.current(clicked.key);
      }
    };
    chart.on("click", handleClick);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => {
        if (!chart.isDisposed()) {
          const narrow = host.clientWidth > 0 && host.clientWidth < 460;
          try {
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
            chart.resize();
          } catch {
            // Ignore transient resize failures during teardown
          }
        }
      });
      resizeObserver.observe(host);
    }

    return () => {
      resizeObserver?.disconnect();
      try {
        chart.off("click", handleClick);
        chart.dispose();
      } catch {
        // Ignore teardown errors when canvas context is unavailable
      }
      chartRef.current = null;
    };
  }, [renderFailed]);

  // Update chart option whenever data or selection changes
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || chart.isDisposed() || renderFailed) {
      return;
    }

    const textPrimary = readCssToken("--ds-text-primary", "");
    const textSecondary = readCssToken("--ds-text-secondary", "");
    const dividerQuiet = readCssToken("--ds-divider-quiet", "");
    const surfaceSlate = readCssToken("--ds-surface-slate", "");
    const edgeStrong = readCssToken("--ds-edge-strong", "");
    const accentApricot = readCssToken("--ds-accent-apricot", "");
    const fontSans = readCssToken("--ds-font-sans", "sans-serif");
    const metaFontSize = readCssPxToken("--ds-text-meta-size", 13);
    const compactFontSize = readCssPxToken("--ds-text-compact-size", 11);
    const reduced = prefersReducedMotion();

    const hostWidth = hostRef.current?.clientWidth ?? 0;
    const isNarrow = hostWidth > 0 && hostWidth < 460;

    const option: PrototypeBarOption = {
      animation: !reduced,
      animationDuration: reduced ? 0 : 180,
      backgroundColor: "transparent",
      textStyle: {
        color: textPrimary,
        fontFamily: fontSans,
      },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: surfaceSlate,
        borderColor: edgeStrong,
        borderWidth: 1,
        textStyle: {
          color: textPrimary,
          fontSize: metaFontSize,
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
              ? `<div style="color:${textSecondary};margin-top:2px">${escapeHtml(item.detail)}</div>`
              : "";
          return `<div><strong>${escapeHtml(item.fullLabel)}</strong><div>${escapeHtml(item.durationLabel)} (${String(item.percent)}%)</div>${detailLine}</div>`;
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
          color: textPrimary,
          fontSize: metaFontSize,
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
                color: readCssToken(item.colorVar, accentApricot),
                borderColor: isSelected ? accentApricot : dividerQuiet,
                borderWidth: isSelected ? 2 : 1,
                borderRadius: [0, 4, 4, 0],
              },
            };
          }),
          emphasis: {
            itemStyle: {
              borderColor: accentApricot,
              borderWidth: 2,
            },
          },
          label: {
            show: true,
            position: "right",
            color: textSecondary,
            fontSize: compactFontSize,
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
      queueMicrotask(() => setRenderFailed(true));
    }
  }, [items, selectedKey, renderFailed]);

  // Sync keyboard focus / hover from the linked accessible table into ECharts highlight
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
  }, [highlightedKey, items, renderFailed]);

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
