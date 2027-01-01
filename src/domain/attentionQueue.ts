import { watcherSeams } from "./reviewContinuity.ts";
import type { InspectionInterval } from "./timeInspection.ts";

export interface AttentionItem extends InspectionInterval {
  readonly label: string;
  readonly durationMs: number;
  readonly isContinuation?: boolean;
  readonly projectId?: string | null | undefined;
  readonly categoryId?: string | null | undefined;
  readonly manualProject?: boolean;
  readonly manualCategory?: boolean;
  readonly site?: boolean;
}

// Both timelines are chronological. An edit or midnight can split one capture,
// and a watcher event can span an idle break, so use the original Observed span.
function* assignedCaptures<T extends AttentionItem>(items: readonly T[], observed: readonly InspectionInterval[]) {
  let index = 0;
  for (const item of items) {
    if (item.kind !== "active" || (!item.manualProject && !item.manualCategory)) continue;
    const start = Date.parse(item.start);
    let capture = observed[index];
    while (capture && Date.parse(capture.end) <= start) {
      index++;
      capture = observed[index];
    }
    if (capture?.kind === "active" && Date.parse(capture.start) <= start) yield { item, capture };
  }
}

function repeatedAssignments<T extends AttentionItem>(items: readonly T[], observed: readonly InspectionInterval[]) {
  const groups = new Map<string, Set<InspectionInterval>>();
  const matches = new Set<T>();
  const candidates: { item: T; key: string }[] = [];
  for (const { item, capture } of assignedCaptures(items, observed)) {
    const remember = (field: string, id: string) => {
      const key = JSON.stringify([item.site, item.label, field, id]);
      const captures = groups.get(key) ?? new Set<InspectionInterval>();
      captures.add(capture);
      groups.set(key, captures);
      candidates.push({ item, key });
    };
    if (item.manualProject && item.projectId) remember("project", item.projectId);
    if (item.manualCategory && item.categoryId) remember("category", item.categoryId);
  }
  for (const { item, key } of candidates) {
    if ((groups.get(key)?.size ?? 0) > 1) matches.add(item);
  }
  return [...matches];
}

export function attentionQueue<T extends AttentionItem>(
  items: readonly T[],
  observed: readonly InspectionInterval[],
  incompleteRanges: readonly { start: string; end: string }[] = [],
) {
  const active = items.filter((item) => item.kind === "active" || item.kind === "manual-entry");
  const unknown = items.filter((item) => item.kind === "unknown");
  const seams = watcherSeams(unknown, incompleteRanges);
  // At the edge of a Day or Week the other piece of the gap isn't loaded.
  const isSeam = (item: T) => !item.isContinuation && seams.get(item.start) === item.end;
  const groups = {
    project: active.filter((item) => !item.projectId),
    category: active.filter((item) => !item.categoryId),
    repeated: repeatedAssignments(active, observed),
    unknown: unknown.filter((item) => !isSeam(item)),
    idle: items.filter((item) => item.kind === "idle"),
    seams: unknown.filter(isSeam),
  };
  // Reasons overlap. In particular, one interval can lack both assignments.
  return (Object.keys(groups) as (keyof typeof groups)[]).map((reason) => ({
    reason, items: groups[reason],
    durationMs: groups[reason].reduce((sum, item) => sum + item.durationMs, 0),
  })).filter(({ items: matches }) => matches.length > 0);
}
