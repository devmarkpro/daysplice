import {
  AI_DEFAULT_MAX_PACKET_BYTES, CONTRACT_VERSION, DEFAULT_AI_DISCLOSURE_FIELDS_V1,
  DEFAULT_AI_PASSWORD_MANAGER_EXCLUSIONS_V1, aiDisclosurePolicyV1Schema,
  putAiDisclosurePolicyRequestV1Schema, type AiDisclosurePolicyV1, type AiPolicyResponseV1,
  type AiPacketPreviewRequestV1, type AiPacketPreviewResponseV1, type PutAiDisclosurePolicyRequestV1,
  type TimelineQueryV1, type VerifyAiPacketRequestV1,
} from "../contracts/index.ts";

export function defaultAiPolicy(): AiDisclosurePolicyV1 {
  return aiDisclosurePolicyV1Schema.parse({
    policyRevision: 1, fields: DEFAULT_AI_DISCLOSURE_FIELDS_V1, featureOverrides: {},
    exclusions: DEFAULT_AI_PASSWORD_MANAGER_EXCLUSIONS_V1, privateBrowsingMode: "omit",
    maxPacketBytes: AI_DEFAULT_MAX_PACKET_BYTES, rememberedApprovals: [],
    updatedAt: "1970-01-01T00:00:00.000Z",
  });
}

export class AiPolicyConflict extends Error {
  readonly code: "revision-conflict" | "packet-changed" | "packet-expired";
  constructor(code: AiPolicyConflict["code"]) {
    super(code === "revision-conflict" ? "AI settings changed. Reload the policy before saving."
      : code === "packet-expired" ? "This preview expired. Preview the data again."
        : "The data or provider changed. Preview the data again.");
    this.code = code;
  }
}

export function policyResponse(policy: AiDisclosurePolicyV1, revokedApprovalsCount = 0): AiPolicyResponseV1 {
  return { contractVersion: CONTRACT_VERSION, policy, revokedApprovalsCount };
}

export function revisePolicy(current: AiDisclosurePolicyV1, input: PutAiDisclosurePolicyRequestV1, now: string) {
  const { expectedRevision, ...next } = putAiDisclosurePolicyRequestV1Schema.parse(input);
  if (current.policyRevision !== expectedRevision) throw new AiPolicyConflict("revision-conflict");
  // Approvals belong to an exact revision. Never carry them to a new disclosure policy.
  const policy = aiDisclosurePolicyV1Schema.parse({
    ...current, ...next, updatedAt: now, policyRevision: expectedRevision + 1, rememberedApprovals: [],
  });
  return policyResponse(policy, current.rememberedApprovals.length);
}

export function setInspectorPreference(
  current: AiDisclosurePolicyV1, preview: AiPacketPreviewResponseV1, remember: boolean, now: string,
) {
  const { providerId, packet: { feature }, manifest: { policyRevision } } = preview;
  if (current.policyRevision !== policyRevision || !providerId || feature === "autopilot") {
    throw new AiPolicyConflict("packet-changed");
  }
  const approvals = current.rememberedApprovals.filter((a) => a.providerId !== providerId || a.feature !== feature);
  if (remember) approvals.push({ providerId, feature, policyRevision, approvedAt: now,
    ...(preview.manifest.watcherScope ? { watcherScope: preview.manifest.watcherScope } : {}) });
  return policyResponse(aiDisclosurePolicyV1Schema.parse({ ...current, rememberedApprovals: approvals }));
}

export function timelineQuery(request: AiPacketPreviewRequestV1): TimelineQueryV1 {
  const { deviceId, date, start, end } = request;
  if (date) return { kind: "local-day", deviceId, localDate: date };
  if (!start || !end) throw new RangeError("Choose a day or a range.");
  return { kind: "half-open-range", deviceId, start, end };
}

// Server-only bounds on a live review. Watchers publish their most recent heartbeat
// independently, so the last observed instant can differ from the preview clock.
export interface NarrativeReadBounds {
  readonly asOfMs: number;
  readonly throughMs: ReadonlyMap<string, number>;
}

// The server and Demo retain only the query and its receipt, never the inspected packet.
type Receipt = Pick<AiPacketPreviewResponseV1, "packetHash" | "providerId" | "model" | "expiresAt">;
interface Binding { watcherScope?: string | undefined; session: string; query: AiPacketPreviewRequestV1; receipt: Receipt; bounds?: NarrativeReadBounds }

export class AiPacketPreviewStore {
  private readonly pending = new Map<string, Binding>();

  register(session: string, query: AiPacketPreviewRequestV1, preview: AiPacketPreviewResponseV1, bounds?: NarrativeReadBounds) {
    if (this.pending.size >= 64) {
      const oldest = this.pending.keys().next().value;
      if (oldest) this.pending.delete(oldest);
    }
    const { previewId, packetHash, providerId, model, expiresAt } = preview;
    this.pending.set(previewId, { watcherScope: preview.manifest.watcherScope, session, query: { ...query }, receipt: { packetHash, providerId, model, expiresAt },
      ...(bounds ? { bounds: { asOfMs: bounds.asOfMs, throughMs: new Map(bounds.throughMs) } } : {}) });
  }

  consume(session: string, request: VerifyAiPacketRequestV1, nowMs: number) {
    const entry = this.pending.get(request.previewId);
    if (!entry || entry.session !== session) throw new AiPolicyConflict("packet-expired");
    this.pending.delete(request.previewId);
    const { receipt, query } = entry;
    if (Date.parse(receipt.expiresAt) <= nowMs) throw new AiPolicyConflict("packet-expired");
    if (request.packetHash !== receipt.packetHash) throw new AiPolicyConflict("packet-changed");
    return {
      query,
      bounds: entry.bounds,
      verify(rebuilt: AiPacketPreviewResponseV1, checkedAtMs: number) {
        if (Date.parse(receipt.expiresAt) <= checkedAtMs) throw new AiPolicyConflict("packet-expired");
        if (entry.watcherScope !== rebuilt.manifest.watcherScope || receipt.packetHash !== rebuilt.packetHash || receipt.providerId !== rebuilt.providerId ||
          receipt.model !== rebuilt.model || query.expectedRevision !== rebuilt.manifest.policyRevision) {
          throw new AiPolicyConflict("packet-changed");
        }
      },
    };
  }
}
