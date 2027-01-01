import type { AiBriefScopeV1 } from "../contracts/aiBrief.ts";
import { titleSuggestionSchema, type TitleOutput, type TitleSuggestion, type TitleResults } from "../contracts/aiTitles.ts";
import { CONTRACT_VERSION, type AiRunErrorV1, type AiPacketPreviewRequestV1 } from "../contracts/index.ts";
import { validateTitleOutput, type TitleTarget } from "../domain/aiTitles.ts";
import { renderAiText } from "../domain/aiGrounding.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

export function verifyTitleScope(query: AiPacketPreviewRequestV1, scope: AiBriefScopeV1) {
  if (query.feature !== "session-titles" || query.deviceId !== scope.deviceId || query.date !== scope.date ||
      (query.basis ?? "edited") !== "edited") throw new AiPolicyConflict("packet-changed");
}

export function titleRows(source: PacketProjection, output: TitleOutput, runId: string) {
  const { packet, providerId } = source.preview;
  if (!validateTitleOutput(output, packet)) throw new RangeError("Invalid title suggestions.");
  const byStart = new Map(source.targets.map((t) => [t.start, t]));
  return output.suggestions.map(({ handle, title, summary }) => {
    const anchor = source.anchors.find((a) => a.handle === handle);
    const target = anchor && byStart.get(anchor.start);
    if (!target) throw new AiPolicyConflict("packet-changed");
    const { targetFingerprint, start, end, workBlockId } = target;
    return titleSuggestionSchema.parse({ kind: "session-title", id: crypto.randomUUID(), runId, providerId,
      deviceId: source.key.deviceId, date: packet.range.localDates[0], start, end, workBlockId, targetFingerprint,
      status: "pending", title, summary: renderAiText(summary, packet.facts) });
  });
}

export function titleResults(rows: readonly TitleSuggestion[], targets: readonly TitleTarget[], enabled: boolean,
  changed = 0, error: AiRunErrorV1 | null = null): TitleResults {
  const fresh = new Set(targets.map((t) => t.targetFingerprint));
  const items = rows.filter((r) => r.status === "pending").map((row) => ({ ...row, stale: !fresh.has(row.targetFingerprint) }));
  return { contractVersion: CONTRACT_VERSION, items, enabled, changed, error };
}
