import { isValidIsoDate, type ReportRangePreset } from "../../domain/index.ts";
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
}

function date(value?: string | null) {
  return value && isValidIsoDate(value) ? value : null;
}

function identifier(value: string | null, device = false) {
  const pattern = device ? /^[a-zA-Z0-9._-]{1,128}$/ : /^[a-zA-Z0-9_-]{1,128}$/;
  return value && pattern.test(value.trim()) ? value.trim() : null;
}

export function parseWorkspaceRoute(url: URL): WorkspaceRoute {
  const query = url.searchParams;
  const segments = url.pathname.split("/").filter(Boolean);
  const demo = segments[0] === "demo";
  if (demo) segments.shift();
  const legacy = !segments.length;
  const view = legacy ? query.get("view") : segments[0];
  const rangeView = view === "week" || view === "reports" ? view : "day";
  const preset = legacy ? query.get("reportPreset") : segments[1];
  const custom = rangeView === "reports" && preset === "custom";
  const reportStart = custom ? date(legacy ? query.get("reportStart") : segments[2]) : null;
  const reportEnd = custom ? date(legacy ? query.get("reportEnd") : segments[3]) : null;
  const anchor = legacy
    ? query.get("date")
    : custom
      ? reportStart
      : rangeView === "reports" && (preset === "week" || preset === "day")
        ? segments[2]
        : segments[1];
  return {
    mode: demo || (legacy && query.get("mode") === "demo") ? "demo" : "live",
    rangeView,
    date: date(anchor),
    device: identifier(query.get("device"), true),
    viewBasis: query.get("basis") === "observed" ? "observed" : "edited",
    projectFilter: identifier(query.get("project")),
    categoryFilter: identifier(query.get("category")),
    reportPreset:
      custom && reportStart && reportEnd
        ? "custom"
        : rangeView === "reports" && preset === "day"
          ? "day"
          : "week",
    reportStart,
    reportEnd,
  };
}

export function workspaceUrl(route: WorkspaceRoute) {
  const path = route.mode === "demo" ? ["demo"] : [];
  path.push(route.rangeView);
  const custom = route.rangeView === "reports" && route.reportPreset === "custom";
  const start = date(route.reportStart);
  const end = date(route.reportEnd);
  if (custom && start && end) {
    path.push("custom", start, end);
  } else {
    if (route.rangeView === "reports" && (route.reportPreset === "day" || route.date)) {
      path.push(route.reportPreset === "day" ? "day" : "week");
    }
    if (route.date) path.push(route.date);
  }
  const params = new URLSearchParams();
  if (route.device) params.set("device", route.device);
  if (route.viewBasis === "observed") params.set("basis", "observed");
  if (route.projectFilter) params.set("project", route.projectFilter);
  if (route.categoryFilter) params.set("category", route.categoryFilter);
  return `/${path.join("/")}${params.size ? `?${params}` : ""}`;
}
