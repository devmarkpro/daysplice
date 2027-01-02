import {
  getMonthKeyForDate,
  getQuarterKeyForDate,
  getYearKeyForDate,
  isValidIsoDate,
  type ReportRangePreset,
} from "../../domain/index.ts";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { TimelineRangeView } from "./useDayReview.ts";
import { isToolView, parseWorkspaceRoute, workspaceUrl, type WorkspaceRoute } from "./workspaceRoute.ts";

export type NonSettingsRangeView = Exclude<TimelineRangeView, "settings" | "organize">;

export interface HistoryReturnMetadata {
  readonly anchor: string | null;
  readonly returnView: NonSettingsRangeView | null;
  readonly customStart: string | null;
  readonly customEnd: string | null;
  readonly reportPreset: ReportRangePreset | null;
  readonly reportStart: string | null;
  readonly reportEnd: string | null;
}

function parseNonSettingsRangeView(value: unknown): NonSettingsRangeView | null {
  if (
    value === "day" ||
    value === "week" ||
    value === "month" ||
    value === "quarter" ||
    value === "year" ||
    value === "custom" ||
    value === "reports"
  ) {
    return value;
  }
  return null;
}

function parseReportPresetValue(value: unknown): ReportRangePreset | null {
  if (value === "day" || value === "week" || value === "custom") {
    return value;
  }
  return null;
}

function parseIsoDateValue(value: unknown): string | null {
  return typeof value === "string" && isValidIsoDate(value) ? value : null;
}

export function readHistoryReturnMetadata(rawState?: unknown): HistoryReturnMetadata {
  let state: unknown = rawState;
  if (state === undefined) {
    try {
      state = typeof window !== "undefined" ? window.history.state : null;
    } catch {
      state = null;
    }
  }
  if (typeof state !== "object" || state === null) {
    return {
      anchor: null,
      returnView: null,
      customStart: null,
      customEnd: null,
      reportPreset: null,
      reportStart: null,
      reportEnd: null,
    };
  }
  const record = state as Record<string, unknown>;
  return {
    anchor: parseIsoDateValue(record["anchor"]),
    returnView: parseNonSettingsRangeView(record["returnView"]),
    customStart: parseIsoDateValue(record["customStart"]),
    customEnd: parseIsoDateValue(record["customEnd"]),
    reportPreset: parseReportPresetValue(record["reportPreset"]),
    reportStart: parseIsoDateValue(record["reportStart"]),
    reportEnd: parseIsoDateValue(record["reportEnd"]),
  };
}

function shouldRestoreAnchorDate(route: WorkspaceRoute, anchor: string): boolean {
  if (!route.date || route.rangeView === "custom" || route.reportPreset === "custom") {
    return true;
  }
  if (route.rangeView === "month") {
    return getMonthKeyForDate(anchor) === getMonthKeyForDate(route.date);
  }
  if (route.rangeView === "quarter") {
    return getQuarterKeyForDate(anchor) === getQuarterKeyForDate(route.date);
  }
  if (route.rangeView === "year") {
    return getYearKeyForDate(anchor) === getYearKeyForDate(route.date);
  }
  return false;
}

// Only navigation metadata goes into history, never the timeline, drafts or report content.
export function useWorkspaceHistory(
  route: WorkspaceRoute,
  resolvedDate: string | null,
  restore: (route: WorkspaceRoute, historyMeta: HistoryReturnMetadata) => void,
  syncWorkspaceUrl = true,
  guardLeave?: (resume: () => void) => boolean,
  returnView?: NonSettingsRangeView,
) {
  const current = useRef<{ visit: string; index: number; reports: boolean } | null>(null);
  const restoring = useRef(false);
  const onRestore = useEffectEvent(restore);
  const onGuardLeave = useEffectEvent((resume: () => void) => guardLeave?.(resume) ?? false);
  const url = workspaceUrl(route);
  const visit = `${url.split("?")[0]}:${route.device ?? ""}`;

  useLayoutEffect(() => {
    const previous = current.current;
    const push = previous !== null && !restoring.current && previous.visit !== visit;
    const index = (previous?.index ?? window.history.state?.dayspliceIndex ?? 0) + Number(push);
    const reports = route.rangeView === "reports";
    const hash = reports && (!push || previous?.reports) ? window.location.hash : "";
    const effectiveReturnView: NonSettingsRangeView =
      isToolView(route.rangeView) ? (returnView ?? "day") : route.rangeView;
    const state = {
      dayspliceIndex: index,
      anchor: resolvedDate,
      returnView: effectiveReturnView,
      customStart: parseIsoDateValue(route.customStart),
      customEnd: parseIsoDateValue(route.customEnd),
      reportPreset: route.reportPreset,
      reportStart: parseIsoDateValue(route.reportStart),
      reportEnd: parseIsoDateValue(route.reportEnd),
    };
    try {
      if (!syncWorkspaceUrl) {
        // The gallery keeps its own address, but Reports still writes a section fragment.
        if (!reports && window.location.hash) {
          window.history.replaceState(
            window.history.state,
            "",
            window.location.pathname + window.location.search,
          );
        }
        return;
      }
      if (push) window.history.pushState(state, "", url + hash);
      else window.history.replaceState(state, "", url + hash);
    } catch {
      // Embedded clients may provide read-only history. Keep navigation usable in memory.
    }
    current.current = { visit, index, reports };
    restoring.current = false;
  }, [
    syncWorkspaceUrl,
    url,
    visit,
    resolvedDate,
    route.rangeView,
    route.customStart,
    route.customEnd,
    route.reportPreset,
    route.reportStart,
    route.reportEnd,
    returnView,
  ]);

  useEffect(() => {
    if (!syncWorkspaceUrl) return;
    function go(event: PopStateEvent) {
      const index = event.state?.dayspliceIndex;
      const previous = current.current;
      const route = parseWorkspaceRoute(new URL(window.location.href));
      const target = workspaceUrl(route);
      if (
        target === `${window.location.pathname}${window.location.search}` &&
        previous?.index === index &&
        previous?.visit === `${target.split("?")[0]}:${route.device ?? ""}`
      )
        return;
      // Do not strand an editor on another day or silently discard a draft.
      const dialog = Array.from(document.querySelectorAll("dialog[open]")).at(-1);
      if (dialog && previous && Number.isSafeInteger(index) && index !== previous.index) {
        window.history.go(previous.index - index);
        dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return;
      }
      if (previous && Number.isSafeInteger(index) && index !== previous.index) {
        const delta = previous.index - index;
        if (onGuardLeave(() => { window.history.go(-delta); })) {
          window.history.go(delta);
          return;
        }
      }
      if (previous && Number.isSafeInteger(index)) previous.index = index;
      restoring.current = true;
      const meta = readHistoryReturnMetadata(event.state);
      if (meta.anchor !== null && shouldRestoreAnchorDate(route, meta.anchor)) {
        onRestore({ ...route, date: meta.anchor }, meta);
      } else {
        onRestore(route, meta);
      }
    }
    window.addEventListener("popstate", go);
    return () => window.removeEventListener("popstate", go);
  }, [syncWorkspaceUrl]);
}
