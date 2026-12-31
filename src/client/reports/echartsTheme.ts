import { relativeLuminance } from "../styles/contrast.ts";
import { readCssToken } from "../styles/readCssToken.ts";
import type { OrganizationColorV1 } from "../../contracts/index.ts";

export interface ReportChartThemeTokens {
  readonly lightMarker: string;
  readonly darkMarker: string;
  readonly bgInk: string;
  readonly surfaceSlate: string;
  readonly dividerQuiet: string;
  readonly edgeStrong: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly accentApricot: string;
  readonly fontSans: string;
  readonly metaFontSize: number;
  readonly compactFontSize: number;
  readonly microFontSize: number;
  readonly sectionFontSize: number;
  readonly chartSymbolSize: number;
  readonly chartSymbolSizeLg: number;
  readonly treemapHeaderHeight: number;
  readonly treemapLabelLineHeight: number;
  readonly treemapLabelPadY: number;
  readonly treemapLabelPadX: number;
  readonly sankeyMinHeight: number;
  readonly sankeyRowHeight: number;
  readonly sankeyNodeWidth: number;
  readonly sankeyNodeGap: number;
  readonly sankeyLabelMaxWidth: number;
  readonly sankeyLabelMaxWidthNarrow: number;
  readonly radiusSwatch: number;
  readonly spaceHalf: number;
  readonly space1: number;
  readonly reducedMotion: boolean;
}

export { readCssToken };

export function readCssPxToken(name: string, fallbackPx: number): number {
  const parsed = Number.parseFloat(readCssToken(name, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackPx;
}

export function colorVarForCategoryColor(
  categoryId: string | null,
  color: OrganizationColorV1,
): string {
  return categoryId === null ? "--ds-category-unassigned" : `--ds-color-${color}`;
}

export function fillVarForCategoryColor(
  categoryId: string | null,
  color: OrganizationColorV1,
): string {
  return categoryId === null ? "--ds-fill-unassigned" : `--ds-fill-${color}`;
}

export function escapeTooltipHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;
  } catch {
    return false;
  }
}

export function isCanvas2dAvailable(): boolean {
  try {
    const probe = document.createElement("canvas");
    return typeof probe.getContext === "function" && probe.getContext("2d") !== null;
  } catch {
    return false;
  }
}

export function readReportChartTheme(): ReportChartThemeTokens {
  return {
    lightMarker: readCssToken("--ds-heatmap-marker-light"),
    darkMarker: readCssToken("--ds-heatmap-marker-dark"),
    bgInk: readCssToken("--ds-bg-ink"),
    surfaceSlate: readCssToken("--ds-surface-slate"),
    dividerQuiet: readCssToken("--ds-divider-quiet"),
    edgeStrong: readCssToken("--ds-edge-strong"),
    textPrimary: readCssToken("--ds-text-primary"),
    textSecondary: readCssToken("--ds-text-secondary"),
    accentApricot: readCssToken("--ds-accent-apricot"),
    fontSans: readCssToken("--ds-font-sans", "sans-serif"),
    metaFontSize: readCssPxToken("--ds-text-meta-size", 13),
    compactFontSize: readCssPxToken("--ds-text-compact-size", 11),
    microFontSize: readCssPxToken("--ds-text-micro-size", 9),
    sectionFontSize: readCssPxToken("--ds-text-section-size", 20),
    chartSymbolSize: readCssPxToken("--ds-chart-symbol-size", 8),
    chartSymbolSizeLg: readCssPxToken("--ds-chart-symbol-size-lg", 9),
    treemapHeaderHeight: readCssPxToken("--ds-treemap-header-height", 24),
    treemapLabelLineHeight: readCssPxToken("--ds-treemap-label-line-height", 16),
    treemapLabelPadY: readCssPxToken("--ds-treemap-label-pad-y", 4),
    treemapLabelPadX: readCssPxToken("--ds-treemap-label-pad-x", 6),
    sankeyMinHeight: readCssPxToken("--ds-report-sankey-height", 360),
    sankeyRowHeight: readCssPxToken("--ds-sankey-row-height", 34),
    sankeyNodeWidth: readCssPxToken("--ds-sankey-node-width", 14),
    sankeyNodeGap: readCssPxToken("--ds-sankey-node-gap", 10),
    sankeyLabelMaxWidth: readCssPxToken("--ds-sankey-label-max-width", 184),
    sankeyLabelMaxWidthNarrow: readCssPxToken("--ds-sankey-label-max-width-narrow", 104),
    radiusSwatch: readCssPxToken("--ds-radius-swatch", 3),
    spaceHalf: readCssPxToken("--ds-space-half", 2),
    space1: readCssPxToken("--ds-space-1", 4),
    reducedMotion: prefersReducedMotion(),
  };
}

/**
 * Converts a `#RRGGBB` CSS token hex color + opacity [0..1] into an `rgba(...)` string for heatmap fill scaling.
 */
export function hexColorWithAlpha(hexOrCss: string, alpha: number): string {
  const rgb = parseHexRgb(hexOrCss);
  return rgb ? `rgba(${rgb.join(", ")}, ${fillOpacity(alpha)})` : hexOrCss;
}

function fillOpacity(alpha: number) {
  return Number(Math.max(0.18, Math.min(1, alpha)).toFixed(2));
}

function markerInk(rgb: readonly number[], theme: ReportChartThemeTokens) {
  // Choose the stronger of black and white, including on translucent cells.
  return relativeLuminance(rgb) > 0.179 ? theme.darkMarker : theme.lightMarker;
}

export function categoryMarkerInk(color: string, alpha: number, theme: ReportChartThemeTokens) {
  const fill = parseHexRgb(color);
  const backdrop = parseHexRgb(theme.bgInk);
  if (!fill || !backdrop) return theme.textPrimary;
  const opacity = fillOpacity(alpha);
  return markerInk(fill.map((channel, index) =>
    Math.round(channel * opacity + (backdrop[index] ?? 0) * (1 - opacity))), theme);
}

export interface FocusChartScaleTokens {
  readonly scale0: string;
  readonly scale25: string;
  readonly scale50: string;
  readonly scale75: string;
  readonly scale100: string;
  readonly lineContext: string;
  readonly lineDistraction: string;
}

export function readFocusChartScaleTokens(): FocusChartScaleTokens {
  return {
    scale0: readCssToken("--ds-focus-scale-0"),
    scale25: readCssToken("--ds-focus-scale-25"),
    scale50: readCssToken("--ds-focus-scale-50"),
    scale75: readCssToken("--ds-focus-scale-75"),
    scale100: readCssToken("--ds-focus-scale-100"),
    lineContext: readCssToken("--ds-focus-line-context"),
    lineDistraction: readCssToken("--ds-focus-line-distraction"),
  };
}

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (match?.[1] === undefined) {
    return null;
  }
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function focusColorsForScore(score: number, scale: FocusChartScaleTokens, theme: ReportChartThemeTokens) {
  const clamped = Math.max(0, Math.min(100, score));
  const stops = [scale.scale0, scale.scale25, scale.scale50, scale.scale75, scale.scale100];
  const segmentPos = (clamped / 100) * (stops.length - 1);
  const lowIndex = Math.min(stops.length - 2, Math.floor(segmentPos));
  const t = segmentPos - lowIndex;
  const fromHex = stops[lowIndex] ?? scale.scale50;
  const toHex = stops[lowIndex + 1] ?? scale.scale50;
  const fromRgb = parseHexRgb(fromHex);
  const toRgb = parseHexRgb(toHex);
  if (fromRgb === null || toRgb === null) {
    return { fill: fromHex, marker: theme.darkMarker };
  }
  const r = Math.round(fromRgb[0] + (toRgb[0] - fromRgb[0]) * t);
  const g = Math.round(fromRgb[1] + (toRgb[1] - fromRgb[1]) * t);
  const b = Math.round(fromRgb[2] + (toRgb[2] - fromRgb[2]) * t);
  return {
    fill: `rgb(${String(r)}, ${String(g)}, ${String(b)})`,
    marker: markerInk([r, g, b], theme),
  };
}
