import { parse } from "tldts";
import {
  AI_DEFAULT_PACKET_PREVIEW_TTL_MS, CONTRACT_VERSION, parseAiPacketPreviewResponseV1,
  type AiDisplayProviderIdV1, type AiPacketPreviewResponseV1,
} from "../contracts/index.ts";
import { enrichPacket, type WatcherInput } from "../domain/aiWatcherContext.ts";
import { buildAiPacket, type AiPacketInput } from "../domain/aiPacket.ts";

import { digestJson } from "./watcherContext.ts";
export { digestJson } from "./watcherContext.ts";

const encoder = new TextEncoder();

function registrableDomain(host: string) {
  const result = parse(host, { extractHostname: false });
  // Use ICANN boundaries only. A private hosted subdomain can name an account.
  return result.isIcann ? result.domain : null;
}

export async function projectPacket(
  input: Omit<AiPacketInput, "registrableDomain" | "byteLength">,
  providerId: AiDisplayProviderIdV1 | null, model: string | null, nowMs: number, watchers?: WatcherInput,
) {
  const options = { ...input, registrableDomain, byteLength: (s: string) => encoder.encode(s).length };
  const result = buildAiPacket(options);
  const { packet, manifest, anchors, choices, classificationBounds, classificationSpans, catalogGroups } = result;
  if (watchers) {
    const scope = enrichPacket(result, options, watchers);
    if (scope.length) manifest.watcherScope = await digestJson(scope);
  }
  const preview = await signPreview(packet, manifest, input.policy, providerId, model, nowMs);
  return { preview, anchors, choices, classificationBounds, classificationSpans, catalogGroups };
}

export async function signPreview(packet: AiPacketPreviewResponseV1["packet"], manifest: AiPacketPreviewResponseV1["manifest"],
  policy: AiPacketInput["policy"], providerId: AiDisplayProviderIdV1 | null, model: string | null, nowMs: number) {
  const packetHash = await digestJson(packet);
  const rememberedApprovalActive = policy.rememberedApprovals.some((a) =>
    a.feature === packet.feature && a.providerId === providerId && a.policyRevision === policy.policyRevision && a.watcherScope === manifest.watcherScope);
  return parseAiPacketPreviewResponseV1({
    contractVersion: CONTRACT_VERSION, previewId: crypto.randomUUID(), packetHash,
    expiresAt: new Date(nowMs + AI_DEFAULT_PACKET_PREVIEW_TTL_MS).toISOString(),
    providerId, model, rememberedApprovalActive, packet, manifest,
  });
}

export async function buildPacketPreview(...args: Parameters<typeof projectPacket>): Promise<AiPacketPreviewResponseV1> {
  return (await projectPacket(...args)).preview;
}
