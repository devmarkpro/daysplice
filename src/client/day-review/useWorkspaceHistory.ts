import {
  getMonthKeyForDate,
  getQuarterKeyForDate,
  getYearKeyForDate,
  isValidIsoDate,
} from "../../domain/index.ts";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { parseWorkspaceRoute, workspaceUrl, type WorkspaceRoute } from "./workspaceRoute.ts";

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
  restore: (route: WorkspaceRoute) => void,
  syncWorkspaceUrl = true,
) {
  const current = useRef<{ visit: string; index: number; reports: boolean } | null>(null);
  const restoring = useRef(false);
  const onRestore = useEffectEvent(restore);
  const url = workspaceUrl(route);
  const visit = `${url.split("?")[0]}:${route.device ?? ""}`;

  useLayoutEffect(() => {
    const previous = current.current;
    const push = previous !== null && !restoring.current && previous.visit !== visit;
    const index = (previous?.index ?? window.history.state?.dayspliceIndex ?? 0) + Number(push);
    const reports = route.rangeView === "reports";
    const hash = reports && (!push || previous?.reports) ? window.location.hash : "";
    const state = { dayspliceIndex: index, anchor: resolvedDate };
    try {
      if (!syncWorkspaceUrl) {
        // The gallery keeps its own address, but Reports still writes a section fragment.
        if (!reports && window.location.hash) {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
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
  }, [syncWorkspaceUrl, url, visit, resolvedDate, route.rangeView]);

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
      if (previous && Number.isSafeInteger(index)) previous.index = index;
      restoring.current = true;
      const anchor = event.state?.anchor;
      if (
        typeof anchor === "string" &&
        isValidIsoDate(anchor) &&
        shouldRestoreAnchorDate(route, anchor)
      ) {
        onRestore({ ...route, date: anchor });
      } else onRestore(route);
    }
    window.addEventListener("popstate", go);
    return () => window.removeEventListener("popstate", go);
  }, [syncWorkspaceUrl]);
}
