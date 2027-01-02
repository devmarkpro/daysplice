import type { CatalogOutput, StarterRequest } from "../contracts/aiCatalog.ts";
import type { AutopilotPreferences, AutopilotRun, OrganizeOutput } from "../contracts/autopilot.ts";
import { catalogIssue, catalogNameKey } from "../domain/aiCatalog.ts";
import { formatLocalDateInTimeZone, getLocalDayRange } from "../domain/timeZone.ts";
import type { CatalogGroupTarget } from "../domain/aiPacket.ts";
import type { SpanFieldOverride } from "../domain/organization.ts";
import { unassignedCaptures } from "../domain/aiSuggestions.ts";
import type { PacketProjection } from "./aiTimeline.ts";
import type { planAutomaticChanges } from "./autopilot.ts";
import { planStarter } from "./starter.ts";
import { digestJson } from "./watcherContext.ts";

type Plan = Awaited<ReturnType<typeof planAutomaticChanges>>;
function recurring(group: CatalogGroupTarget, zone: string) {
  const days = new Set<string>();
  let periods = 0;
  let end = 0;
  for (const span of [...group.intervals ?? []].sort((a, b) => a.start.localeCompare(b.start))) {
    const start = Date.parse(span.start);
    if (start - end >= 20 * 60_000) periods++;
    days.add(formatLocalDateInTimeZone(start, zone));
    end = Math.max(end, Date.parse(span.end));
  }
  return days.size >= 2 && periods >= 3;
}

interface Bounds { start: string; end: string }

// Autopilot can merge adjacent captures; an uncovered millisecond must still reject the exception.
export function coveredByReviewedGroup(span: Bounds, sorted: readonly Bounds[]) {
  let cursor = span.start;
  for (const item of sorted) {
    if (item.start > cursor) break;
    if (item.end > cursor) cursor = item.end;
    if (cursor >= span.end) return true;
  }
  return false;
}

export async function reviewedShares(names: PacketProjection, source: PacketProjection, output: OrganizeOutput,
  history: AutopilotRun[], shares: Map<string, number>) {
  const approved = new Set(history.filter((r) => r.status === "applied" && !r.rollbackRevision).flatMap((r) => r.reviewedPatterns ?? []));
  if (!approved.size) return;
  const entries = output.assignments;
  for (const choice of new Set(entries.map((entry) => entry.choice))) {
    const rows = entries.filter((entry) => entry.choice === choice);
    const id = source.choices.get(choice);
    if (!id || rows.length <= entries.length * 0.6) continue;
    const field = choice.startsWith("p") ? "project" : "category";
    const reviewed: Bounds[] = [];
    for (const group of names.catalogGroups.values()) {
      if (!approved.has(await digestJson([source.key.deviceId, field, group.key, id]))) continue;
      for (const item of group.intervals ?? []) reviewed.push(item);
    }
    reviewed.sort((a, b) => a.start.localeCompare(b.start));
    const matches = rows.every(({ handle }) => {
      const bounds = source.classificationBounds.get(handle);
      if (!bounds) return false;
      const spans = unassignedCaptures(source.spans, { ...bounds, field });
      return spans.length > 0 && spans.every((s) => coveredByReviewedGroup(s, reviewed));
    });
    if (matches) shares.set(choice, 1);
  }
}

export function hasRecurringGroups(names: PacketProjection, date: string) {
  const zone = names.preview.packet.reportingTimeZone;
  const { start, end } = getLocalDayRange(date, zone);
  return !names.incomplete?.length && [...names.catalogGroups.values()].some((group) => recurring(group, zone) &&
    group.intervals?.some((item) => item.start >= start && item.end <= end));
}

export async function appendCatalog(plan: Plan, names: PacketProjection, output: CatalogOutput, prefs: AutopilotPreferences,
  existing: readonly SpanFieldOverride[], history: AutopilotRun[], now: Date, reviewed: boolean) {
  const { run, changes } = plan;
  const { packet, packetHash, manifest } = names.preview;
  if (catalogIssue(output, packet) || names.incomplete?.length) throw new RangeError("Invalid naming proposal.");
  const { start, end } = getLocalDayRange(run.date, packet.reportingTimeZone);
  const choices: StarterRequest["choices"] = [];
  const groups = new Map<string, CatalogGroupTarget>();
  const declined = new Set(history.filter((r) => r.status === "undone" || r.rollbackRevision).flatMap((r) => r.catalogPatterns ?? []));
  const patterns: string[] = [];
  const flags = new Set<NonNullable<AutopilotRun["flags"]>[number]>(run.flags);
  for (const { group, field, name } of output.suggestions) {
    const local = names.catalogGroups.get(group);
    if (!local || !recurring(local, packet.reportingTimeZone) || !(field === "project" ? prefs.createProjects : prefs.createCategories)) continue;
    const catalog = field === "project" ? names.projects : names.categories;
    const duplicate = catalog.find((v) => catalogNameKey(v.name) === catalogNameKey(name));
    if (duplicate?.archivedAt) flags.add("archived-name");
    if (duplicate || choices.some((c) => c.field === field)) continue;
    const fingerprint = await digestJson([run.deviceId, field, local.key]);
    if (declined.has(fingerprint)) continue;
    const intervals = local.intervals?.filter((i) => i.start >= start && i.end <= end) ?? [];
    if (!intervals.length) continue;
    groups.set(group, { ...local, intervals });
    choices.push({ group, field, name });
    patterns.push(fingerprint);
  }
  run.flags = [...flags];
  if (!choices.length || changes.overrides.length >= 60) return;
  const extra = await planStarter({ deviceId: run.deviceId, start, end, packetHash, expectedRevision: manifest.policyRevision, choices },
    { ...names, catalogGroups: groups }, 0, [...existing, ...changes.overrides], now, 60 - changes.overrides.length);
  if (!extra.run.assignments) return;
  const observed = new Set([...names.catalogGroups.values()].flatMap((g) => (g.intervals ?? [])
    .filter((i) => i.start >= start && i.end <= end).map((i) => `${i.start}/${i.end}`)));
  if (!reviewed && extra.run.assignments > observed.size * 0.6) {
    // A generated label creates a Work Block and would make its interval ineligible on retry.
    changes.blocks.length = 0;
    changes.overrides.length = 0;
    changes.rules.length = 0;
    run.items = [];
    run.labels = 0;
    run.assignments = 0;
    run.rules = 0;
    run.flags.push("high-share");
    run.rejected += extra.run.assignments;
    run.reason = "needs-review";
    return;
  }
  if (reviewed) run.reviewedPatterns = extra.patterns;
  run.catalogPatterns = patterns;
  run.createdProjects = extra.changes.projects.length;
  run.createdCategories = extra.changes.categories.length;
  changes.projects.push(...extra.changes.projects);
  changes.categories.push(...extra.changes.categories);
  changes.overrides.push(...extra.changes.overrides);
  run.items.push(...extra.run.items);
  run.assignments += extra.run.assignments;
}
