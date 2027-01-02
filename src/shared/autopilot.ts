import { formatLocalDateInTimeZone } from "../domain/timeZone.ts";
import { learnedTargets, sameSignal } from "../domain/corrections.ts";
import type { AutopilotPreferences, AutopilotResponse, AutopilotRun, AutopilotSettings, OrganizeOutput, SaveAutopilot } from "../contracts/autopilot.ts";
import { CONTRACT_VERSION, type AiDisclosurePolicyV1 } from "../contracts/index.ts";
import { filterActions } from "../domain/autopilot.ts";
import { planTitleBlocks, type AcceptedTitle } from "../domain/aiTitles.ts";
import { unassignedCaptures } from "../domain/aiSuggestions.ts";
import type { Project, Category, CapturedWorkBlock, SpanFieldOverride, AssignmentRule } from "../domain/index.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

export async function consent(settings: AutopilotSettings, policy: AiDisclosurePolicyV1, input: SaveAutopilot, now: string, zone: string,
  catalog: { projects: readonly Project[]; categories: readonly Category[] }) {
  if (settings.revision !== input.expectedRevision) throw new AiPolicyConflict("revision-conflict");
  const { digestJson } = await import("./aiPreview.ts");
  const revision = settings.revision + 1;
  const preferences = input.preferences;
  const today = formatLocalDateInTimeZone(Date.parse(now), zone);
  for (const match of preferences?.learned ?? []) {
    const items = match.field === "project" ? catalog.projects : catalog.categories;
    if (!items.some((item) => item.id === match.targetId && !item.archivedAt)) throw new AiPolicyConflict("packet-changed");
    const saved = settings.preferences?.deviceId === preferences?.deviceId && settings.preferences?.learned?.some((m) =>
      sameSignal(m, match) && m.startsOn === match.startsOn && m.targetId === match.targetId);
    if (!saved && match.startsOn <= today) throw new AiPolicyConflict("packet-changed");
  }
  const consentHash = preferences ? await digestJson({ revision, policyRevision: policy.policyRevision, preferences }) : null;
  if (input.consentHash && consentHash !== input.consentHash) throw new AiPolicyConflict("packet-changed");
  const next: AutopilotSettings = { preferences, revision, policyRevision: policy.policyRevision, consentHash,
    state: preferences ? "active" : "off", firstRun: true, updatedAt: now };
  return { next, pendingHash: input.consentHash ? null : consentHash };
}

export function autoResponse(settings: AutopilotSettings, runs: AutopilotRun[], patch: Partial<AutopilotResponse> = {}): AutopilotResponse {
  return { contractVersion: CONTRACT_VERSION, settings, runs: runs.slice(0, 30), pendingHash: null, preview: null, retained: 0, message: "", ...patch };
}

// UI-only projection. Descriptions are derived from edit snapshots, never the run ledger.
export function describeChanges(run: AutopilotRun, changes: { projects?: readonly Project[]; categories?: readonly Category[]; blocks: readonly CapturedWorkBlock[];
  overrides: readonly SpanFieldOverride[]; rules: readonly AssignmentRule[] }, name: (id: string) => string) {
  const describe = (id: string, text: string) => ({ id, runId: run.id, text: text.slice(0, 512), owned: true });
  return [
    ...(changes.projects ?? []).map((p) => describe(p.id, `Create project ${p.name} (${p.color})`)),
    ...(changes.categories ?? []).map((c) => describe(c.id, `Create category ${c.name} (${c.color})`)),
    ...changes.blocks.map((b) => describe(b.id, b.label)),
    ...changes.overrides.map((o) => describe(o.id, [o.projectId, o.categoryId].flatMap((id) => id ? [name(id)] : []).join(" · "))),
    ...changes.rules.map((r) => describe(r.id, r.name)),
  ];
}

export function newRun(prefs: AutopilotPreferences, trigger: AutopilotRun["trigger"], date: string, fingerprint: string, startedAt: string): AutopilotRun {
  return { id: crypto.randomUUID(), providerId: prefs.providerId, deviceId: prefs.deviceId, trigger, date, status: "running", startedAt,
    fingerprint, postFingerprint: null, revision: null, rollbackRevision: null, labels: 0, assignments: 0, rules: 0, calls: 0,
    bytes: 0, rejected: 0, reason: null, artifacts: [], items: [] };
}

export async function planAutomaticChanges(source: PacketProjection, prefs: AutopilotPreferences, input: OrganizeOutput,
  initial: AutopilotRun, previous: AutopilotRun[], existing: { workBlocks: readonly CapturedWorkBlock[]; fieldOverrides: readonly SpanFieldOverride[] },
  supported: Map<number, AssignmentRule>, historicalShare: Map<string, number>, now: string) {
  const { digestJson } = await import("./aiPreview.ts");
  const run = structuredClone(initial);
  const { packet } = source.preview;
  const filtered = filterActions(input, packet, prefs, historicalShare, new Set(supported.keys()));
  const empty = { projects: [] as Project[], categories: [] as Category[], blocks: [] as CapturedWorkBlock[], overrides: [] as SpanFieldOverride[], rules: [] as AssignmentRule[] };
  const { deviceId } = prefs;
  run.rejected = filtered.rejected;
  if (filtered.quarantine) {
    run.status = "quarantined";
    run.reason = "anomaly";
    return { run, changes: empty };
  }
  if (run.rejected) run.reason = "needs-review";
  const declined = new Set(previous.flatMap((r) => r.items.filter((i) => i.reverted).map((i) => i.fingerprint)));
  const accepted: AcceptedTitle[] = [];
  const targets = new Map(source.targets.map((t) => [t.start, t]));
  for (const { handle, title } of filtered.titles) {
    const point = source.anchors.find((entry) => entry.handle === handle);
    const target = point && targets.get(point.start);
    if (!target || declined.has(target.targetFingerprint)) continue;
    const { start, end, workBlockId, evidence, targetFingerprint } = target;
    accepted.push({ evidence, suggestion: { id: crypto.randomUUID(), kind: "session-title", runId: run.id, deviceId,
      date: run.date, title, summary: "", status: "accepted", start, end, workBlockId, targetFingerprint, providerId: prefs.providerId } });
  }
  const { after: blocks } = planTitleBlocks(accepted, existing.workBlocks, now, () => `blk-${crypto.randomUUID()}`);
  blocks.forEach((block, i) => run.items.push({ id: block.id, kind: "label", fingerprint: accepted[i]?.suggestion.targetFingerprint ?? run.fingerprint, reverted: false }));
  const byRange = new Map<string, SpanFieldOverride>();
  function assign(start: string, end: string, field: "project" | "category", value: string) {
    const key = `${start}/${end}`;
    const item = byRange.get(key) ?? { id: `ovr-${crypto.randomUUID()}`, start, end, deviceId, projectOverridden: false,
      categoryOverridden: false, projectId: null, categoryId: null, createdAt: now, updatedAt: now, sourceAnchors: [] };
    byRange.set(key, { ...item, [`${field}Overridden`]: true, [`${field}Id`]: value });
  }
  for (const { handle, choice } of filtered.assignments) {
    const bounds = source.classificationBounds.get(handle);
    const value = source.choices.get(choice);
    if (!bounds || !value) continue;
    const field = choice.startsWith("p") ? "project" : "category";
    for (const span of unassignedCaptures(source.spans, { ...bounds, field })) {
      if (existing.fieldOverrides.some((o) => o.deviceId === deviceId && o.start < span.end && span.start < o.end)) continue;
      assign(span.start, span.end, field, value);
    }
  }
  if (prefs.actions.assignments && prefs.learned?.length && !source.incomplete?.length) {
    const occupied = existing.fieldOverrides.filter((o) => o.deviceId === deviceId);
    const matches = learnedTargets(source.spans, prefs.learned, occupied, new Set(source.choices.values()),
      packet.reportingTimeZone, Date.parse(now));
    for (const { start, end, field, value } of matches) {
      assign(start, end, field, value);
    }
  }
  const overrides: SpanFieldOverride[] = [];
  for (const item of byRange.values()) {
    const fingerprint = await digestJson([deviceId, item.start, item.end, item.projectId, item.categoryId]);
    if (declined.has(fingerprint) || overrides.length >= 60) continue;
    overrides.push(item);
    run.items.push({ kind: "assignment", id: item.id, fingerprint, reverted: false });
  }
  const rules: AssignmentRule[] = [];
  for (const [index, rule] of supported) {
    const proposal = input.rules[index];
    if (!proposal || !filtered.rules.includes(proposal)) continue;
    const fingerprint = await digestJson([rule.conditions, rule.projectId, rule.categoryId]);
    if (declined.has(fingerprint)) continue;
    rules.push(rule);
    run.items.push({ kind: "rule", id: rule.id, fingerprint, reverted: false });
  }
  run.labels = blocks.length;
  run.assignments = overrides.length;
  run.rules = rules.length;
  return { run, changes: { ...empty, blocks, overrides, rules } };
}
