import { briefArtifactV1Schema, type AiBriefScopeV1, type AiBriefV1, type BriefArtifactV1, type BriefResponseV1 } from "../contracts/aiBrief.ts";
import { CONTRACT_VERSION, type AiFeatureIdV1, type AiPacketPreviewRequestV1, type AiRunErrorV1, type AiRunLedgerRecordV1 } from "../contracts/index.ts";
import { validateBrief } from "../domain/aiGrounding.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

export function verifyBriefScope(query: AiPacketPreviewRequestV1, scope: AiBriefScopeV1) {
  if (query.feature !== "daily-brief" || query.date !== scope.date || query.deviceId !== scope.deviceId ||
      (query.basis ?? "edited") !== "edited") throw new AiPolicyConflict("packet-changed");
}

export function savedBrief(artifact: BriefArtifactV1 | null, source: PacketProjection, enabled: boolean,
  error: AiRunErrorV1 | null = null): BriefResponseV1 {
  const stale = !!artifact && (artifact.evidenceFingerprint !== source.evidenceFingerprint ||
    artifact.policyRevision !== source.preview.manifest.policyRevision);
  const approvedProviderId = source.preview.rememberedApprovalActive ? source.preview.providerId : null;
  return { contractVersion: CONTRACT_VERSION, artifact, stale, enabled, approvedProviderId, error };
}

export function makeBrief(source: PacketProjection, brief: AiBriefV1, run: AiRunLedgerRecordV1) {
  const { preview, anchors, evidenceFingerprint } = source;
  const blockers = validateBrief(brief, preview.packet);
  if (blockers === null) throw new RangeError("Invalid daily brief.");
  return briefArtifactV1Schema.parse({ kind: "daily-brief", basis: "edited", runId: run.id, providerId: run.providerId,
    disclosedFields: run.disclosedFields,
    promptVersion: run.promptVersion, createdAt: run.createdAt, evidenceFingerprint, policyRevision: run.policyRevision,
    brief, facts: preview.packet.facts, citations: anchors, blockers });
}

/** The prompt each feature sends, recorded with every run so history says which wording produced it. */
const PROMPT_VERSIONS: Record<AiFeatureIdV1, string> = {
  "daily-brief": "brief.v1",
  "session-titles": "titles.v1",
  "classify-rules": "classify.v1",
  "range-review": "review.v1",
  autopilot: "organize.v1",
  "name-catalog": "catalog.v1",
};

export function briefRun(source: PacketProjection, metadata: Pick<AiRunLedgerRecordV1,
  "id" | "providerVersion" | "effort" | "status" | "errorCode" | "outputHash" | "latencyMs" | "createdAt">): AiRunLedgerRecordV1 {
  const { providerId, model, packetHash, manifest } = source.preview;
  if (!providerId || !model) throw new AiPolicyConflict("packet-changed");
  const feature = source.preview.packet.feature;
  const promptVersion = PROMPT_VERSIONS[feature];
  return { feature, providerId, model, packetHash, promptVersion,
    packetBytes: manifest.utf8Bytes, approxTokens: manifest.approxTokens, policyRevision: manifest.policyRevision,
    disclosedFields: manifest.disclosedFields, ...metadata };
}
