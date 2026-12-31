import { isValidIsoDate } from "../../domain/index.ts";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { parseWorkspaceRoute, workspaceUrl, type WorkspaceRoute } from "./workspaceRoute.ts";

// Only navigation metadata goes into history, never the timeline, drafts or report content.
export function useWorkspaceHistory(route: WorkspaceRoute, restore: (route: WorkspaceRoute) => void) {
  const current = useRef<{ visit: string; index: number } | null>(null);
  const restoring = useRef(false);
  const onRestore = useEffectEvent(restore);
  const url = workspaceUrl(route);
  const visit = `${url.split("?")[0]}:${route.device ?? ""}`;

  useLayoutEffect(() => {
    const previous = current.current;
    const push = previous !== null && !restoring.current && previous.visit !== visit;
    const index = (previous?.index ?? window.history.state?.dayspliceIndex ?? 0) + Number(push);
    const hash = !push && route.rangeView === "reports" ? window.location.hash : "";
    const state = { dayspliceIndex: index, anchor: route.date };
    try {
      if (push) window.history.pushState(state, "", url + hash);
      else window.history.replaceState(state, "", url + hash);
    } catch {
      // Embedded clients may provide read-only history. Keep navigation usable in memory.
    }
    current.current = { visit, index };
    restoring.current = false;
  }, [url, visit, route.date, route.rangeView]);

  useEffect(() => {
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
      if (
        document.querySelector("dialog[open]") &&
        previous &&
        Number.isSafeInteger(index) &&
        index !== previous.index
      ) {
        window.history.go(previous.index - index);
        return;
      }
      if (previous && Number.isSafeInteger(index)) previous.index = index;
      restoring.current = true;
      const anchor = event.state?.anchor;
      if (
        route.reportPreset === "custom" &&
        (anchor === null || (typeof anchor === "string" && isValidIsoDate(anchor)))
      ) {
        onRestore({ ...route, date: anchor });
      } else onRestore(route);
    }
    window.addEventListener("popstate", go);
    return () => window.removeEventListener("popstate", go);
  }, []);
}
