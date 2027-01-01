import { assignmentProposalSchema, assignmentSampleSchema, type AssignmentOutput, type AssignmentProposal, type AssignmentResults, type AssignmentSample } from "../contracts/aiAssignments.ts";
import { CONTRACT_VERSION } from "../contracts/index.ts";
import { suggestedRule, unassignedCaptures, validClassification } from "../domain/aiSuggestions.ts";
import { addCalendarDays, getLocalDayRange } from "../domain/timeZone.ts";
import { MAX_REPORT_RANGE_MS } from "../domain/reports.ts";
import type { RulesetPreviewResult } from "../domain/assignmentRules.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

export function sampleQuery(source: PacketProjection, maxRangeMs = MAX_REPORT_RANGE_MS) {
  const { key, preview: { packet } } = source;
  const date = packet.range.localDates[0];
  if (!date) throw new AiPolicyConflict("packet-changed");
  const start = getLocalDayRange(addCalendarDays(date, -13), packet.reportingTimeZone).start;
  return { kind: "half-open-range" as const, deviceId: key.deviceId,
    start: new Date(Math.max(Date.parse(start), Date.parse(key.rangeEnd) - Math.min(maxRangeMs, MAX_REPORT_RANGE_MS))).toISOString(), end: key.rangeEnd };
}

async function fingerprint(source: PacketProjection, scope: Pick<AssignmentProposal, "field" | "value" | "start" | "end" | "rule">) {
  const { digestJson } = await import("./aiPreview.ts");
  const catalog = scope.field === "project" ? source.projects : source.categories;
  const choice = catalog.find((item) => item.id === scope.value && !item.archivedAt);
  return digestJson([source.key.deviceId, source.preview.manifest.policyRevision, scope.field, choice?.id, choice?.name,
    scope.start, scope.end, unassignedCaptures(source.spans, scope), scope.rule?.conditions ?? null, scope.rule ? source.rules : []]);
}

export async function assignmentRows(source: PacketProjection, output: AssignmentOutput, runId: string, previous: readonly AssignmentProposal[]) {
  const { preview: { packet, providerId } } = source;
  if (!validClassification(output, packet)) throw new RangeError("Invalid assignment proposal.");
  const rows: AssignmentProposal[] = [];
  for (const proposal of output.proposals) {
    const { field, choice, handle, rationale } = proposal;
    const value = source.choices.get(choice);
    const name = packet.catalog?.find((c) => c.id === choice)?.name;
    const bounds = source.classificationBounds.get(handle);
    if (!value || !name || !bounds) throw new AiPolicyConflict("packet-changed");
    const id = crypto.randomUUID();
    const rule = suggestedRule(proposal, value, `rule-${id}`, name, source.rules, source.projects, source.categories);
    if (proposal.match !== "session" && !rule) continue;
    const durationMs = unassignedCaptures(source.spans, { ...bounds, field }).reduce((sum, s) => sum + s.durationMs, 0);
    if (!durationMs) continue;
    const targetFingerprint = await fingerprint(source, { ...bounds, field, value, rule: rule ? { ...rule, conditions: [...rule.conditions] } : null });
    if (previous.some((r) => r.targetFingerprint === targetFingerprint && r.status !== "accepted")) continue;
    rows.push(assignmentProposalSchema.parse({ ...bounds, field, value, handle, name, rationale, id, providerId,
      deviceId: source.key.deviceId, date: packet.range.localDates[0], runId, status: "pending", rule,
      durationMs, targetFingerprint, kind: rule ? "rule" : "assignment" }));
  }
  return rows;
}

export type SampleRunner = (rule: NonNullable<AssignmentProposal["rule"]>) => Promise<RulesetPreviewResult>;
export async function assignmentResults(source: PacketProjection, rows: readonly AssignmentProposal[], sample: SampleRunner,
  enabled: boolean, maxRangeMs = MAX_REPORT_RANGE_MS): Promise<AssignmentResults> {
  const items: AssignmentResults["items"] = [];
  const { digestJson } = await import("./aiPreview.ts");
  const { start, end } = sampleQuery(source, maxRangeMs);
  for (const row of rows) {
    if (row.status !== "pending" || await fingerprint(source, row) !== row.targetFingerprint) continue;
    let preview: AssignmentSample | null = null;
    if (row.rule) {
      const { summary, examples, validation } = await sample(row.rule);
      const count = summary.ruleMatchCounts.find((c) => c.ruleId === row.rule?.id);
      if (!validation.valid || !count || count.categoryMatches + count.projectMatches < 2 || summary.changedSpanCount < 2) continue;
      const previewHash = await digestJson([row.id, row.targetFingerprint, start, end, summary, examples]);
      preview = assignmentSampleSchema.parse({ start, end, previewHash, summary, examples });
    }
    items.push({ ...row, sample: preview });
  }
  items.sort((a, b) => b.durationMs - a.durationMs || a.start.localeCompare(b.start));
  return { contractVersion: CONTRACT_VERSION, items, enabled, changed: 0, error: null };
}
