import type { StarterRequest, StarterResult } from "../contracts/aiCatalog.ts";
import type { Category, Project, SpanFieldOverride } from "../domain/organization.ts";
import { suggestOrganizationColor } from "../domain/organization.ts";
import { catalogNameKey } from "../domain/aiCatalog.ts";
import { checkStarterRange, matchStarterGroups } from "../domain/starter.ts";
import { standardPreferences } from "../domain/autopilot.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";
import { newRun } from "./autopilot.ts";
import { digestJson } from "./watcherContext.ts";

export function starterQuery({ deviceId, start, end, expectedRevision }: StarterRequest) {
  return { feature: "name-catalog" as const, basis: "edited" as const, start, end, deviceId, expectedRevision };
}

type Choice = StarterRequest["choices"][number];
export async function planStarter(input: StarterRequest, source: PacketProjection,
  revision: number, existing: readonly SpanFieldOverride[], now: Date, capacity = 60) {
  const { deviceId, choices, packetHash, confirm } = input;
  const { packet, providerId, model } = source.preview;
  const first = checkStarterRange(input, now.getTime(), packet.reportingTimeZone);
  if (!providerId || packetHash !== source.preview.packetHash || source.incomplete?.length) throw new AiPolicyConflict("packet-changed");
  const stamp = now.toISOString();
  const projects: Project[] = [];
  const categories: Category[] = [];
  const catalog = (field: Choice["field"]) => field === "project" ? source.projects : source.categories;
  const lookup = (choice: Choice) => catalog(choice.field).find((item) => catalogNameKey(item.name) === catalogNameKey(choice.name));
  const keys = new Set<string>();
  for (const choice of choices) {
    const group = packet.groups?.find((g) => g.handle === choice.group);
    const key = `${choice.group}:${choice.field}`;
    if (!group?.unassigned.includes(choice.field) || keys.has(key)) throw new AiPolicyConflict("packet-changed");
    keys.add(key);
    const found = lookup(choice);
    if (found && (found.archivedAt || !packet.catalog?.some((item) => item.id.startsWith(choice.field === "project" ? "p" : "c") && item.name === found.name))) {
      throw new RangeError("Choose a different name or an active item in the preview.");
    }
  }
  const matches = matchStarterGroups(source.catalogGroups, choices, [...existing, ...(source.protectedBlocks ?? [])], (c) => !!lookup(c), now.getTime()).slice(0, capacity);
  const hash = await digestJson([starterQuery(input), packetHash, model, providerId, revision, matches, choices]);
  if (confirm && (hash !== confirm || !matches.length)) throw new AiPolicyConflict("packet-changed");
  const run = newRun(standardPreferences(deviceId, providerId), "manual", first, hash, stamp);
  const result: StarterResult = { hash, applied: !!confirm, counts: matches.length, changes: [], projectMs: 0, categoryMs: 0 };
  const changes = new Map<Choice, StarterResult["changes"][number]>();
  function resolve(choice: Choice | null | undefined, ms: number) {
    if (!choice) return null;
    const found = lookup(choice);
    const created = choice.field === "project" ? projects : categories;
    const previous = created.find((v) => catalogNameKey(v.name) === catalogNameKey(choice.name));
    const summary = changes.get(choice) ?? { ...choice, durationMs: 0, create: !found && !previous };
    summary.durationMs += ms;
    changes.set(choice, summary);
    if (choice.field === "project") result.projectMs += ms;
    else result.categoryMs += ms;
    if (found) return found.id;
    if (previous) return previous.id;
    const color = suggestOrganizationColor(choice.name, [...catalog(choice.field), ...created].filter((i) => !i.archivedAt).map((i) => i.color));
    summary.color = color;
    const item = { id: `${choice.field === "project" ? "proj" : "cat"}-${crypto.randomUUID()}`, name: choice.name,
      color, archivedAt: null, createdAt: stamp, updatedAt: stamp };
    if (choice.field === "project") projects.push(item);
    else categories.push({ ...item, scope: "global", projectId: null });
    return item.id;
  }
  const overrides: SpanFieldOverride[] = [];
  for (const { start, end, project, category } of matches) {
    const ms = Date.parse(end) - Date.parse(start);
    const projectId = resolve(project, ms);
    const categoryId = resolve(category, ms);
    const id = `ovr-${crypto.randomUUID()}`;
    overrides.push({ id, start, end, deviceId, projectId, categoryId, projectOverridden: !!projectId,
      categoryOverridden: !!categoryId, sourceAnchors: [], createdAt: stamp, updatedAt: stamp });
    run.items.push({ id, kind: "assignment", reverted: false, fingerprint: await digestJson([deviceId, start, end, projectId, categoryId]) });
  }
  result.changes = [...changes.values()];
  const patterns = new Set<string>();
  for (const choice of changes.keys()) {
    const created = choice.field === "project" ? projects : categories;
    const target = lookup(choice) ?? created.find((item) => catalogNameKey(item.name) === catalogNameKey(choice.name));
    const group = source.catalogGroups.get(choice.group);
    if (target && group) patterns.add(await digestJson([deviceId, choice.field, group.key, target.id]));
  }
  if (confirm) run.reviewedPatterns = [...patterns];
  run.createdProjects = projects.length;
  run.createdCategories = categories.length;
  run.assignments = overrides.length;
  return { result, run, patterns: [...patterns], changes: { projects, categories, overrides, blocks: [], rules: [] } };
}
