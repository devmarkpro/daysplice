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
  const { packet, manifest, anchors, choices, classificationBounds, classificationSpans, catalogGroups } = buildAiPacket({ ...input, registrableDomain, byteLength: (s) => encoder.encode(s).length });
  const preview = await signPreview(packet, manifest, input.policy, providerId, model, nowMs);
  return { preview, anchors, choices, classificationBounds, classificationSpans, catalogGroups };
}

export async function signPreview(packet: AiPacketPreviewResponseV1["packet"], manifest: AiPacketPreviewResponseV1["manifest"],
  policy: AiPacketInput["policy"], providerId: AiDisplayProviderIdV1 | null, model: string | null, nowMs: number) {
  const packetHash = await digestJson(packet);
  const rememberedApprovalActive = policy.rememberedApprovals.some((a) =>
    a.feature === packet.feature && a.providerId === providerId && a.policyRevision === policy.policyRevision);
  return parseAiPacketPreviewResponseV1({
    contractVersion: CONTRACT_VERSION, previewId: crypto.randomUUID(), packetHash,
    expiresAt: new Date(nowMs + AI_DEFAULT_PACKET_PREVIEW_TTL_MS).toISOString(),
    providerId, model, rememberedApprovalActive, packet, manifest,
  });
}

export async function buildPacketPreview(...args: Parameters<typeof projectPacket>): Promise<AiPacketPreviewResponseV1> {
  return (await projectPacket(...args)).preview;
}
