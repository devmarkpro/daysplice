import { parse } from "tldts";
import {
  AI_DEFAULT_PACKET_PREVIEW_TTL_MS, CONTRACT_VERSION, parseAiPacketPreviewResponseV1,
  type AiDisplayProviderIdV1, type AiPacketPreviewResponseV1,
} from "../contracts/index.ts";
import { buildAiPacket, type AiPacketInput } from "../domain/aiPacket.ts";

const encoder = new TextEncoder();

function registrableDomain(host: string) {
  const result = parse(host, { extractHostname: false });
  // Use ICANN boundaries only. A private hosted subdomain can name an account.
  return result.isIcann ? result.domain : null;
}

export async function digestJson(value: unknown) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value))));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function projectPacket(
  input: Omit<AiPacketInput, "registrableDomain" | "byteLength">,
  providerId: AiDisplayProviderIdV1 | null, model: string | null, nowMs: number,
) {
  const { packet, manifest, anchors, choices, classificationBounds, classificationSpans } = buildAiPacket({ ...input, registrableDomain, byteLength: (s) => encoder.encode(s).length });
  const packetHash = await digestJson(packet);
  const rememberedApprovalActive = input.policy.rememberedApprovals.some((a) =>
    a.feature === input.feature && a.providerId === providerId && a.policyRevision === input.policy.policyRevision);
  const preview = parseAiPacketPreviewResponseV1({
    contractVersion: CONTRACT_VERSION, previewId: crypto.randomUUID(), packetHash,
    expiresAt: new Date(nowMs + AI_DEFAULT_PACKET_PREVIEW_TTL_MS).toISOString(),
    providerId, model, rememberedApprovalActive, packet, manifest,
  });
  return { preview, anchors, choices, classificationBounds, classificationSpans };
}

export async function buildPacketPreview(...args: Parameters<typeof projectPacket>): Promise<AiPacketPreviewResponseV1> {
  return (await projectPacket(...args)).preview;
}
