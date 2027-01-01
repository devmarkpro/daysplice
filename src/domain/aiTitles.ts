import type { AiPacketV1 } from "../contracts/aiPolicy.ts";
import type { TitleOutput, TitleReview, TitleSuggestion } from "../contracts/aiTitles.ts";
import { groundedText, textIssue, type GroundingIssue } from "./aiGrounding.ts";
import { reviewSessions } from "./reviewSessions.ts";
import { EMPTY_ORGANIZATION_FILTER } from "./organization.ts";
import { computeEvidenceFingerprintForRange, findConflictingWorkBlocks, type CapturedWorkBlock } from "./workBlocks.ts";
import type { ReconstructedEditedTimeline } from "./editedTimeline.ts";
import type { EvidenceFingerprint } from "./selectionPlanner.ts";

export interface TitleTarget {
  start: string;
  end: string;
  workBlockId: string | null;
  evidence: EvidenceFingerprint;
  activeMs: number;
  targetFingerprint: string;
}

export function titleCandidates(edited: ReconstructedEditedTimeline, workBlocks: readonly CapturedWorkBlock[], date: string, includeLabeled = false) {
  const groups = reviewSessions(edited.spans, date, EMPTY_ORGANIZATION_FILTER, { workBlocks,
    observedSpans: edited.observed.spans, rangeStartMs: Date.parse(edited.rangeStart), rangeEndMs: Date.parse(edited.rangeEnd) });
  return groups.flatMap(({ block, members, totals, continuesBefore, continuesAfter }) => {
    if ((!includeLabeled && block?.label.trim()) || block?.hidden || continuesBefore || continuesAfter || !totals.active ||
        members.some(({ span }) => span.kind === "manual-entry" || span.kind === "hidden" || (span.kind === "active" && span.privateBrowsing))) return [];
    const active = members.filter(({ span }) => span.kind === "active");
    const start = active[0]?.span.start;
    const end = active.at(-1)?.span.end;
    if (!start || !end) return [];
    const evidence = computeEvidenceFingerprintForRange(edited.observed.spans, Date.parse(start), Date.parse(end));
    if (!evidence.captureCount) return [];
    return [{ start, end, workBlockId: block?.id ?? null, evidence, activeMs: totals.active,
      identity: [start, end, evidence, block ?? null, active.map(({ span }) => span)] }];
  });
}

export function validateTitleOutput(output: TitleOutput, packet: AiPacketV1) {
  return titleIssue(output, packet) === null;
}

export function titleIssue(output: TitleOutput, packet: AiPacketV1): GroundingIssue | null {
  const seen = new Set<string>();
  for (const { handle, title, summary } of output.suggestions) {
    const session = packet.sessions.find((s) => s.handle === handle);
    if (!session || session.label || session.kind === "manual-entry" || seen.has(handle)) return "citation";
    seen.add(handle);
    const evidence = [session.project ?? "", session.category ?? "", ...session.tools.map((t) => t.name), ...(session.sanitizedTitles ?? [])];
    const issue = textIssue(title, evidence, new Set()) ?? textIssue(summary, evidence,
      new Set([session.durationFactId, ...session.tools.map((t) => t.durationFactId)]));
    if (issue) return issue;
  }
  return null;
}

export interface AcceptedTitle { suggestion: TitleSuggestion; evidence: EvidenceFingerprint }

export function selectTitles(request: TitleReview, rows: readonly TitleSuggestion[], targets: readonly TitleTarget[]) {
  const accepted: AcceptedTitle[] = [];
  const dismissed: TitleSuggestion[] = [];
  for (const { id, title } of request.selected) {
    const row = rows.find((item) => item.id === id && item.status === "pending" && item.deviceId === request.deviceId && item.date === request.date);
    if (!row) continue;
    if (request.action === "dismiss") { dismissed.push({ ...row, status: "dismissed" }); continue; }
    const target = targets.find((t) => t.targetFingerprint === row.targetFingerprint && t.workBlockId === row.workBlockId && t.start === row.start && t.end === row.end);
    if (!target) continue;
    // An edited title is user text, but the same plain-text rendering rules apply.
    if (title && !groundedText(title.replace(/\p{N}/gu, "n"), [], new Set())) throw new RangeError("Use a plain title without links or formatting.");
    accepted.push({ suggestion: { ...row, title: title ?? row.title, status: "accepted" }, evidence: target.evidence });
  }
  return { accepted, dismissed };
}

export function planTitleBlocks(accepted: readonly AcceptedTitle[], existing: readonly CapturedWorkBlock[], now: string, newId: () => string) {
  const before: CapturedWorkBlock[] = [];
  const after: CapturedWorkBlock[] = [];
  for (const { suggestion: row, evidence } of accepted) {
    const { deviceId, start, end, title: label } = row;
    if (row.workBlockId) {
      const block = existing.find((item) => item.id === row.workBlockId && item.deviceId === deviceId);
      if (!block || block.hidden || block.label.trim() || block.start > start || block.end < end) throw new RangeError("Work Block changed.");
      before.push(block);
      after.push({ ...block, label, updatedAt: now });
    } else {
      if (findConflictingWorkBlocks([...existing, ...after], deviceId, start, end).length) throw new RangeError("Session is already pinned.");
      after.push({ id: newId(), deviceId, start, end, label, note: "", hidden: false, projectMode: "inherit", categoryMode: "inherit",
        projectId: null, categoryId: null, evidenceFingerprint: evidence, createdAt: now, updatedAt: now });
    }
  }
  return { before, after };
}
