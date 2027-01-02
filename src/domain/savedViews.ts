import { UNASSIGNED_FILTER_VALUE, type TimelineOrganizationFilter } from "./organization.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { listLocalDatesWithActivity } from "./rulesPreview.ts";

export interface SavedView extends TimelineOrganizationFilter { name: string; pinned: boolean }
export interface ViewPreferences { automatic: boolean; saved: SavedView[]; dismissed: string[] }
export interface ViewCatalog {
  projects: readonly { id: string; name: string; archivedAt: string | null }[];
  categories: readonly { id: string; name: string; archivedAt: string | null }[];
}
export function viewKey(filter: TimelineOrganizationFilter) {
  return JSON.stringify([filter.projectId, filter.categoryId]);
}
export function viewDescription(filter: TimelineOrganizationFilter, catalog: ViewCatalog) {
  const labels: string[] = [];
  let archived = false;
  for (const [id, items, kind] of [[filter.projectId, catalog.projects, "project"], [filter.categoryId, catalog.categories, "category"]] as const) {
    if (!id) continue;
    if (id === UNASSIGNED_FILTER_VALUE) { labels.push(`Unassigned ${kind}`); continue; }
    const item = items.find((v) => v.id === id);
    if (!item) return null;
    labels.push(item.name);
    if (item.archivedAt) archived = true;
  }
  return { label: labels.join(" · "), archived };
}

/** Input is the canonical, non-overlapping Edited partition, not raw watcher events. */
export function recurringViews(spans: readonly EditedTimelineSpan[], zone: string) {
  const pairs = new Map<string, { filter: TimelineOrganizationFilter; dates: Set<string>; ms: number }>();
  for (const span of spans) {
    if (span.kind !== "active" && span.kind !== "manual-entry") continue;
    if ((span.kind === "active" && span.privateBrowsing) || !span.projectId || !span.categoryId) continue;
    const filter = { projectId: span.projectId, categoryId: span.categoryId };
    const key = viewKey(filter);
    const row = pairs.get(key) ?? { filter, dates: new Set<string>(), ms: 0 };
    if (row.dates.size < 2) {
      for (const date of listLocalDatesWithActivity([span], zone)) row.dates.add(date);
    }
    row.ms += span.durationMs;
    pairs.set(key, row);
  }
  return [...pairs.values()].filter((v) => v.dates.size >= 2 && v.ms >= 10 * 60000)
    .sort((a, b) => b.ms - a.ms || viewKey(a.filter).localeCompare(viewKey(b.filter))).map((v) => v.filter);
}

export function automaticViews(prefs: ViewPreferences, pairs: readonly TimelineOrganizationFilter[], catalog: ViewCatalog) {
  if (!prefs.automatic) return [];
  const used = new Set([...prefs.dismissed, ...prefs.saved.map(viewKey)]);
  const result: SavedView[] = [];
  for (const filter of pairs) {
    const details = viewDescription(filter, catalog);
    if (!details || details.archived || used.has(viewKey(filter))) continue;
    used.add(viewKey(filter));
    result.push({ ...filter, pinned: false, name: details.label.slice(0, 120) });
    if (result.length === 3) break;
  }
  return result;
}

export function keepView(prefs: ViewPreferences, view: SavedView): ViewPreferences {
  const saved = prefs.saved.filter((v) => viewKey(v) !== viewKey(view));
  return { ...prefs, saved: [...saved, view], dismissed: prefs.dismissed.filter((key) => key !== viewKey(view)) };
}
export function dismissView(prefs: ViewPreferences, view: SavedView): ViewPreferences {
  const key = viewKey(view);
  return { ...prefs, saved: prefs.saved.filter((v) => viewKey(v) !== key), dismissed: [...new Set([...prefs.dismissed, key])] };
}
