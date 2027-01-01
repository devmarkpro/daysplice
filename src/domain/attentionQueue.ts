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
  readonly selection?: { readonly continuationGroupId: string };
}

function repeatedAssignments<T extends AttentionItem>(items: readonly T[]) {
  const groups = new Map<string, Set<string>>();
  const matches = new Set<T>();
  const candidates: { item: T; key: string }[] = [];
  for (const item of items) {
    if (item.kind !== "active" || !item.selection) continue;
    const captureId = item.selection.continuationGroupId;
    const remember = (field: string, id: string) => {
      const key = JSON.stringify([item.site, item.label, field, id]);
      const captures = groups.get(key) ?? new Set<string>();
      // Both halves of an overnight capture are evidence for one assignment.
      captures.add(captureId);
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
    repeated: repeatedAssignments(active),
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
