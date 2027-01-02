import {
  formatIsoMonthKey,
  getMonthKeyForDate,
  getQuarterKeyForDate,
  getYearKeyForDate,
  isValidIsoDate,
  isValidIsoMonthKey,
  isValidIsoQuarterKey,
  isValidIsoYearKey,
  parseIsoQuarterKey,
  type ReportRangePreset,
} from "../../domain/index.ts";
import type { ReviewMode, TimelineRangeView, TimelineViewBasis } from "./useDayReview.ts";

export interface WorkspaceRoute {
  readonly mode: ReviewMode;
  readonly rangeView: TimelineRangeView;
  readonly date: string | null;
  readonly device: string | null;
  readonly viewBasis: TimelineViewBasis;
  readonly projectFilter: string | null;
  readonly categoryFilter: string | null;
  readonly reportPreset: ReportRangePreset;
  readonly reportStart: string | null;
  readonly reportEnd: string | null;
  readonly customStart: string | null;
  readonly customEnd: string | null;
}

function date(value?: string | null): string | null {
  return value && isValidIsoDate(value) ? value : null;
}

function parseMonthAnchor(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  if (isValidIsoMonthKey(value)) {
    return `${value}-01`;
  }
  return date(value);
}

function parseQuarterAnchor(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  if (isValidIsoQuarterKey(value)) {
    const { year, quarter } = parseIsoQuarterKey(value);
    const firstMonth = (quarter - 1) * 3 + 1;
    return `${formatIsoMonthKey(year, firstMonth)}-01`;
  }
  return date(value);
}

function parseYearAnchor(value?: string | null): string | null {
  if (!value) {
    return null;
  }
  if (isValidIsoYearKey(value)) {
    return `${value}-01-01`;
  }
  return date(value);
}

function identifier(value: string | null): string | null {
  const pattern = /^[a-zA-Z0-9_-]{1,128}$/;
  return value && pattern.test(value.trim()) ? value.trim() : null;
}

export function isToolView(view: TimelineRangeView): view is "settings" | "organize" {
  return view === "settings" || view === "organize";
}

function parseRangeView(view: string | null | undefined): TimelineRangeView {
  if (
    view === "week" ||
    view === "month" ||
    view === "quarter" ||
    view === "year" ||
    view === "custom" ||
    view === "reports" ||
    view === "organize" ||
    view === "settings"
  ) {
    return view;
  }
  return "day";
}

export function parseWorkspaceRoute(url: URL): WorkspaceRoute {
  const query = url.searchParams;
  const segments = url.pathname.split("/").filter(Boolean);
  const demo = segments[0] === "demo";
  if (demo) segments.shift();
  const legacy = !segments.length;
  const view = legacy ? query.get("view") : segments[0];
  const rangeView = parseRangeView(view);
  const preset = legacy ? query.get("reportPreset") : segments[1];
  const reportCustom = rangeView === "reports" && preset === "custom";
  const device = query.get("device");
  const fallback = legacy ? date(query.get("date")) : null;

  const reportStart = reportCustom
    ? (date(legacy ? query.get("reportStart") : segments[2]) ?? fallback)
    : null;
  const reportEnd = reportCustom
    ? (date(legacy ? query.get("reportEnd") : segments[3]) ?? fallback)
    : null;

  const customStart =
    rangeView === "custom"
      ? (date(legacy ? (query.get("start") ?? query.get("customStart")) : segments[1]) ?? fallback)
      : null;
  const customEnd =
    rangeView === "custom"
      ? (date(legacy ? (query.get("end") ?? query.get("customEnd")) : segments[2]) ?? customStart)
      : null;

  let resolvedDate: string | null;
  if (isToolView(rangeView)) {
    resolvedDate = null;
  } else if (rangeView === "month") {
    resolvedDate = parseMonthAnchor(legacy ? (query.get("month") ?? query.get("date")) : segments[1]);
  } else if (rangeView === "quarter") {
    resolvedDate = parseQuarterAnchor(
      legacy ? (query.get("quarter") ?? query.get("date")) : segments[1],
    );
  } else if (rangeView === "year") {
    resolvedDate = parseYearAnchor(legacy ? (query.get("year") ?? query.get("date")) : segments[1]);
  } else if (rangeView === "custom") {
    resolvedDate = customStart;
  } else if (rangeView === "reports") {
    const anchor = legacy
      ? query.get("date")
      : reportCustom
        ? reportStart
        : preset === "week" || preset === "day"
          ? segments[2]
          : segments[1];
    resolvedDate = date(anchor);
  } else {
    resolvedDate = date(legacy ? query.get("date") : segments[1]);
  }

  return {
    mode: demo || (legacy && query.get("mode") === "demo") ? "demo" : "live",
    rangeView,
    date: resolvedDate,
    device: device && device.length <= 256 ? device : null,
    viewBasis: query.get("basis") === "observed" ? "observed" : "edited",
    projectFilter: identifier(query.get("project")),
    categoryFilter: identifier(query.get("category")),
    reportPreset: reportCustom ? "custom" : rangeView === "reports" && preset === "day" ? "day" : "week",
    reportStart,
    reportEnd,
    customStart,
    customEnd,
  };
}

export function workspaceUrl(route: WorkspaceRoute): string {
  const path = route.mode === "demo" ? ["demo"] : [];
  path.push(route.rangeView);

  if (isToolView(route.rangeView)) {
    if (route.rangeView === "organize") path.push("autopilot");
  } else if (route.rangeView === "reports") {
    const reportCustom = route.reportPreset === "custom";
    const start = date(route.reportStart);
    const end = date(route.reportEnd);
    if (reportCustom) {
      path.push("custom");
      if (start && end) path.push(start, end);
    } else {
      if (route.reportPreset === "day" || route.date) {
        path.push(route.reportPreset === "day" ? "day" : "week");
      }
      if (route.date) path.push(route.date);
    }
  } else if (route.rangeView === "month") {
    const valid = date(route.date);
    if (valid) path.push(getMonthKeyForDate(valid));
  } else if (route.rangeView === "quarter") {
    const valid = date(route.date);
    if (valid) path.push(getQuarterKeyForDate(valid));
  } else if (route.rangeView === "year") {
    const valid = date(route.date);
    if (valid) path.push(getYearKeyForDate(valid));
  } else if (route.rangeView === "custom") {
    const start = date(route.customStart);
    const end = date(route.customEnd);
    if (start && end) path.push(start, end);
  } else if (route.date) {
    const valid = date(route.date);
    if (valid) path.push(valid);
  }

  const params = new URLSearchParams();
  if (route.device) params.set("device", route.device);
  if (route.viewBasis === "observed") params.set("basis", "observed");
  if (route.projectFilter) params.set("project", route.projectFilter);
  if (route.categoryFilter) params.set("category", route.categoryFilter);
  return `/${path.join("/")}${params.size ? `?${params}` : ""}`;
}
