import type { AiDisclosurePolicyV1, AiDisplayProviderIdV1, AiPacketPreviewRequestV1, AiRunErrorV1, AiRunLedgerRecordV1,
  RollupSummaryResponseV1 } from "../contracts/index.ts";
import { narrativeArtifactSchema, type NarrativeArtifact, type Narrative, type NarrativeResponse, type NarrativeScope } from "../contracts/aiNarrative.ts";
import { comparisonDates, narrativePacket, validateNarrative } from "../domain/aiNarrative.ts";
import type { FocusAnalysisModel } from "../domain/focusMetrics.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

export interface NarrativeKey {
  deviceId: string; rangeStart: string; rangeEnd: string; basis: NarrativeScope["basis"];
}
export function verifyNarrativeScope(query: AiPacketPreviewRequestV1, scope: NarrativeScope) {
  if (query.feature !== "range-review" || query.basis !== scope.basis || query.deviceId !== scope.deviceId ||
    JSON.stringify(query.period) !== JSON.stringify(scope.period)) throw new AiPolicyConflict("packet-changed");
}
export async function projectNarrative(scope: NarrativeScope, policy: AiDisclosurePolicyV1,
  provider: { id: AiDisplayProviderIdV1 | null; model: string | null; now: number; hidden: string[] },
  rollup: (query: ReturnType<typeof periodQuery>) => Promise<RollupSummaryResponseV1 | null>,
  getFocus: (report: RollupSummaryResponseV1) => Promise<FocusAnalysisModel | null>) {
  const report = await rollup(periodQuery(scope));
  if (!report) return null;
  const { range, device } = report;
  const previous = await rollup({ ...periodQuery(scope), ...comparisonDates(range.startDate, range.dayCount) });
  if (!previous) return null;
  if (previous.revision !== report.revision) throw new AiPolicyConflict("packet-changed");
  const focus = range.durationMs <= 336 * 3600_000 && !report.truncated && report.state === "ok" ? await getFocus(report) : null;
  const encoder = new TextEncoder();
  const projected = narrativePacket(report, previous, policy, focus, (s) => encoder.encode(s).length,
    [...provider.hidden, device.hostname, device.deviceId]);
  const { packet, citations, missingCoverage, skipped } = projected;
  const utf8Bytes = encoder.encode(JSON.stringify(packet)).length;
  if (utf8Bytes > policy.maxPacketBytes) throw new RangeError("Review exceeds the packet budget.");
  const { signPreview, digestJson } = await import("./aiPreview.ts");
  const preview = await signPreview(packet, { policyRevision: policy.policyRevision,
    disclosedFields: citations.some((c) => c.target === "category") ? ["categories"] : [],
    includedSessionCount: 0, includedSpanCount: 0, compactedSessionCount: 0, excludedSpanCount: 0,
    excludedDurationMs: 0, privateBrowsingDurationMs: 0, omittedDurationMs: 0, privateActivityDurationMs: 0,
    utf8Bytes, approxTokens: Math.ceil(utf8Bytes / 4), maxPacketBytes: policy.maxPacketBytes,
    compactionSteps: skipped ? ["limited-aggregates"] : [] }, policy, provider.id, provider.model, provider.now);
  const evidenceFingerprint = await digestJson([periodQuery(scope), report.revision, report.byDay, previous.byDay, preview.packetHash, policy.policyRevision]);
  const key = { deviceId: scope.deviceId, rangeStart: range.start, rangeEnd: range.end, basis: scope.basis };
  return { preview, key, evidenceFingerprint, anchors: [], targets: [], spans: [], classificationSpans: [], catalogGroups: new Map(), rules: [], projects: [], categories: [],
    choices: new Map<string, string>(), classificationBounds: new Map<string, {start: string; end: string}>(),
    narrative: { citations, missingCoverage, key, revision: report.revision,
      title: `${scope.basis === "edited" ? "Edited" : "Observed"} review · ${range.startDate} to ${range.endDate}` } };
}

function periodQuery({ period, deviceId, basis }: NarrativeScope) {
  return { horizon: "custom" as const, deviceId, basis, startDate: period.startDate, endDate: period.endDate,
    ...(period.projectId ? { projectId: period.projectId } : {}), ...(period.categoryId ? { categoryId: period.categoryId } : {}) };
}

export function makeNarrative(source: PacketProjection, output: Narrative, run: AiRunLedgerRecordV1) {
  if (!source.narrative || !validateNarrative(output, source.preview.packet)) throw new AiPolicyConflict("packet-changed");
  const { title, citations, missingCoverage } = source.narrative;
  return narrativeArtifactSchema.parse({ title, citations, missingCoverage, output, facts: source.preview.packet.facts,
    runId: run.id, providerId: run.providerId, promptVersion: run.promptVersion, createdAt: run.createdAt,
    policyRevision: run.policyRevision, fingerprint: source.evidenceFingerprint });
}
export function savedNarrative(artifact: NarrativeArtifact | null, source: PacketProjection, enabled: boolean,
  error: AiRunErrorV1 | null = null): NarrativeResponse {
  return { contractVersion: "1.0", enabled, error, artifact, stale: !!artifact && artifact.fingerprint !== source.evidenceFingerprint };
}
