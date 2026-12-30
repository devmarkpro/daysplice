import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { init, type EChartsType } from "echarts/core";
import { isCanvas2dAvailable } from "./echartsTheme.ts";

export interface UseManagedEChartsOptions {
  readonly onDataIndexClick?: (dataIndex: number) => void;
  readonly onChartClick?: (params: unknown) => void;
  readonly onResize?: (chart: EChartsType, host: HTMLDivElement) => void;
}

export interface ManagedEChartsHandle {
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly chartRef: RefObject<EChartsType | null>;
  readonly renderFailed: boolean;
  readonly markRenderFailed: () => void;
}

/**
 * Shared ECharts canvas lifecycle hook handling 2D-canvas feature detection, ResizeObserver,
 * click forwarding, and safe disposal without duplicating boilerplate across report charts.
 */
export function useManagedECharts({
  onDataIndexClick,
  onChartClick,
  onResize,
}: UseManagedEChartsOptions): ManagedEChartsHandle {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const clickRef = useRef(onDataIndexClick);
  const rawClickRef = useRef(onChartClick);
  const resizeRef = useRef(onResize);
  const [renderFailed, setRenderFailed] = useState(() => !isCanvas2dAvailable());

  useEffect(() => {
    clickRef.current = onDataIndexClick;
  }, [onDataIndexClick]);

  useEffect(() => {
    rawClickRef.current = onChartClick;
  }, [onChartClick]);

  useEffect(() => {
    resizeRef.current = onResize;
  }, [onResize]);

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
      rawClickRef.current?.(params);
      if (params.dataIndex !== undefined) {
        clickRef.current?.(params.dataIndex);
      }
    };
    chart.on("click", handleClick);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => {
        if (!chart.isDisposed()) {
          try {
            resizeRef.current?.(chart, host);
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

  const markRenderFailed = useCallback(() => {
    queueMicrotask(() => setRenderFailed(true));
  }, []);

  return {
    hostRef,
    chartRef,
    renderFailed,
    markRenderFailed,
  };
}
