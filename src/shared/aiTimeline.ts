import { COMPLETED_WORK_DELAY_MS } from "../domain/autopilot.ts";
import type { AiDisplayProviderIdV1, AiPacketPreviewRequestV1, AiDisclosurePolicyV1 } from "../contracts/index.ts";
import {
  computeActivityReport, computeEvidenceFingerprintForRange, computeFocusAnalysis, EMPTY_ORGANIZATION_FILTER,
  type AssignmentRule, type CapturedWorkBlock, type Category, type Project, type ReconstructedEditedTimeline,
} from "../domain/index.ts";
import { digestJson, projectPacket } from "./aiPreview.ts";
import type { projectNarrative } from "./narrative.ts";
import { titleCandidates, type TitleTarget } from "../domain/aiTitles.ts";
import type { TitleSuggestion } from "../contracts/aiTitles.ts";

import { contextEnabled, readWatcherInput, type WatcherReader } from "./watcherContext.ts";

interface TimelineInput {
  readWatchers?: WatcherReader | undefined;
  signal?: AbortSignal;
  titles?: readonly TitleSuggestion[];
  incomplete?: readonly { start: string; end: string }[];
  edited: ReconstructedEditedTimeline;
  reportingTimeZone: string;
  projects: readonly Project[];
  categories: readonly Category[];
  workBlocks: readonly CapturedWorkBlock[];
  rules: readonly AssignmentRule[];
  hiddenStrings: readonly string[];
  policy: AiDisclosurePolicyV1;
  query: AiPacketPreviewRequestV1;
  providerId: AiDisplayProviderIdV1 | null;
  model: string | null;
  now: number;
}

export async function projectTimelinePacket(input: TimelineInput) {
  const { edited, query, projects, categories, reportingTimeZone, workBlocks, policy, hiddenStrings } = input;
  const { observed, rangeStart, rangeEnd, rangeDurationMs } = edited;
  const { basis = "edited", feature } = query;
  const spans = basis === "observed" ? observed.spans : edited.spans;
  const key = { deviceId: query.deviceId, rangeStart, rangeEnd };
  const distractionStarts = new Set<string>();
  const targets: TitleTarget[] = [];
  const titleTargets = new Map<string, TitleTarget>();
  if ((feature === "session-titles" || feature === "autopilot") && query.date && basis === "edited") {
    const ignored = new Set(input.titles?.filter((s) => s.status !== "accepted").map((s) => s.targetFingerprint));
    for (const { identity, ...details } of titleCandidates(edited, workBlocks, query.date, feature === "autopilot")) {
      const block = details.workBlockId ? workBlocks.find((b) => b.id === details.workBlockId) : undefined;
      if (feature === "autopilot" && Date.parse(block?.end ?? details.end) > input.now - COMPLETED_WORK_DELAY_MS) continue;
      if (input.incomplete?.some((r) => Date.parse(r.start) < Date.parse(details.end) && Date.parse(r.end) > Date.parse(details.start))) continue;
      const targetFingerprint = await digestJson([key.deviceId, identity, policy.policyRevision]);
      const target = { ...details, targetFingerprint };
      // Existing labels exclude only the title action. An unassigned field may still qualify.
      if (!block?.label.trim()) targets.push(target);
      if (!ignored.has(targetFingerprint)) titleTargets.set(target.start, target);
    }
  }
  let fingerprint = "";
  if (feature === "daily-brief") {
    const report = computeActivityReport({ observed, edited, rangeStart, rangeEnd, rangeDurationMs,
      basis, reportingTimeZone, projects, categories, workBlocks, filter: EMPTY_ORGANIZATION_FILTER });
    const focus = computeFocusAnalysis({ ...report, rangeStart, rangeEnd, categories, projects, binMinutes: 30 });
    for (const event of focus.transitions) if (event.kind === "distraction") distractionStarts.add(event.at);
    // Only the digest stays on this device. None of these local identifiers enter the prompt.
    const capture = computeEvidenceFingerprintForRange(observed.spans, Date.parse(rangeStart), Date.parse(rangeEnd));
    fingerprint = await digestJson([capture, spans, workBlocks, input.rules, reportingTimeZone, policy.policyRevision]);
  }
  const watchers = input.readWatchers && contextEnabled(policy, feature)
    ? await readWatcherInput(input.readWatchers, { deviceId: query.deviceId, start: rangeStart, end: rangeEnd }, input.signal ?? new AbortController().signal)
    : undefined;
  const result = await projectPacket({ policy, basis, feature, reportingTimeZone, rangeStart, rangeEnd,
    spans, projects, categories, workBlocks, hiddenStrings, distractionStarts,
    ...(feature === "session-titles" || feature === "autopilot" ? { titleTargets } : {}),
    ...(feature === "name-catalog" ? { organizeFilter: query.filter ?? EMPTY_ORGANIZATION_FILTER } : {}) },
  input.providerId, input.model, input.now, watchers);
  const evidenceFingerprint = feature === "daily-brief" ? await digestJson([fingerprint, result.preview.packetHash]) : "";
  return { ...result, ...(input.incomplete ? { incomplete: input.incomplete } : {}), ...(feature === "name-catalog" ? { protectedBlocks: workBlocks.map(({ start, end }) => ({ start, end })) } : {}), evidenceFingerprint, key, targets, spans: result.classificationSpans, rules: input.rules, projects, categories };
}

export type PacketProjection = Awaited<ReturnType<typeof projectTimelinePacket>> & {
  narrative?: NonNullable<Awaited<ReturnType<typeof projectNarrative>>>["narrative"];
};
