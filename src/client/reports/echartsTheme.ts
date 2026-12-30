import type { OrganizationColorV1 } from "../../contracts/index.ts";

export interface ReportChartThemeTokens {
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
  readonly sectionFontSize: number;
  readonly reducedMotion: boolean;
}

export function readCssToken(name: string, fallback = ""): string {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value.length > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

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
    sectionFontSize: readCssPxToken("--ds-text-section-size", 20),
    reducedMotion: prefersReducedMotion(),
  };
}

/**
 * Converts a `#RRGGBB` CSS token hex color + opacity [0..1] into an `rgba(...)` string for heatmap fill scaling.
 */
export function hexColorWithAlpha(hexOrCss: string, alpha: number): string {
  const clamped = Math.max(0.18, Math.min(1, alpha));
  const match = /^#([0-9a-f]{6})$/i.exec(hexOrCss.trim());
  if (match?.[1] === undefined) {
    return hexOrCss;
  }
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${clamped.toFixed(2)})`;
}
