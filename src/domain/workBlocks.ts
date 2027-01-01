import type {
  EditedTimelineSpan,
  HiddenTimelineSpan,
  SavedTimelineEntry,
  SourceAnchor,
} from "./editedTimeline.ts";
import { assertValidHalfOpenInterval } from "./interval.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { SpanFieldOverride } from "./organization.ts";
import type {
  ActiveObservedSpan,
  ObservedTimelineSpan,
  ReconstructedObservedTimeline,
} from "./reconstruct.ts";
import { computeEvidenceFingerprint, type EvidenceFingerprint } from "./selectionPlanner.ts";

export type WorkBlockFieldMode = "inherit" | "manual";

export type WorkBlockDriftStatus =
  | "none"
  | "matched"
  | "changed"
  | "missing"
  | "outside-range";

export interface CapturedWorkBlock {
  readonly id: string;
  readonly deviceId: string;
  readonly label: string;
  readonly note: string;
  readonly start: string;
  readonly end: string;
  readonly projectMode: WorkBlockFieldMode;
  readonly projectId: string | null;
  readonly categoryMode: WorkBlockFieldMode;
  readonly categoryId: string | null;
  readonly hidden: boolean;
  readonly evidenceFingerprint: EvidenceFingerprint | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkBlockConflictSummary {
  readonly blockId: string;
  readonly label: string;
  readonly start: string;
  readonly end: string;
}

export interface WorkBlockExceptionCounts {
  readonly projectCount: number;
  readonly categoryCount: number;
  readonly totalCount: number;
}

export type SplitWorkBlockValidation =
  | {
      readonly ok: true;
      readonly splitAtIso: string;
      readonly firstDurationMs: number;
      readonly secondDurationMs: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export const MAX_WORK_BLOCK_NOTE_LENGTH = 4000;

export type MergedWorkBlockNotePlan =
  | {
      readonly ok: true;
      readonly note: string;
    }
  | {
      readonly ok: false;
      readonly combinedLength: number;
      readonly maxLength: number;
    };

export function planMergedWorkBlockNote(
  firstNote: string,
  secondNote: string,
  maxLength: number = MAX_WORK_BLOCK_NOTE_LENGTH,
): MergedWorkBlockNotePlan {
  const firstTrim = firstNote.trim();
  const secondTrim = secondNote.trim();
  const combined =
    firstTrim.length > 0 && secondTrim.length > 0
      ? firstTrim === secondTrim
        ? firstNote
        : `${firstNote}\n\n${secondNote}`
      : firstTrim.length > 0
        ? firstNote
        : secondNote;
  if (combined.length > maxLength) {
    return { ok: false, combinedLength: combined.length, maxLength };
  }
  return { ok: true, note: combined };
}

export interface UnclaimedActiveRun {
  readonly start: string;
  readonly end: string;
  readonly activeMs: number;
  readonly captureCount: number;
}

export type MergeWorkBlocksEligibility =
  | {
      readonly ok: true;
      readonly earlier: CapturedWorkBlock;
      readonly later: CapturedWorkBlock;
      readonly mergedStart: string;
      readonly mergedEnd: string;
      readonly gapMs: number;
      readonly suggestedLabel: string;
      readonly suggestedNote: string;
      readonly combinedNoteExceedsLimit: boolean;
      readonly combinedNoteLength: number;
      readonly labelsDiffer: boolean;
      readonly notesDiffer: boolean;
      readonly projectsDiffer: boolean;
      readonly categoriesDiffer: boolean;
      readonly hiddenDiffers: boolean;
      readonly interveningActiveMs: number;
      readonly interveningActiveCount: number;
    }
  | {
      readonly ok: false;
      readonly reasons: readonly string[];
    };

export interface ConvertWorkBlockPreview {
  readonly blockStart: string;
  readonly blockEnd: string;
  readonly activeCapturedMs: number;
  readonly claimedEntryMs: number;
  readonly blockActiveMs: number;
  readonly claimedDurationMs: number;
  readonly activeDeltaMs: number;
  readonly idleMsClaimed: number;
  readonly unknownMsClaimed: number;
  readonly hiddenMsClaimed: number;
  readonly affectedTools: readonly string[];
  readonly losesAttribution: boolean;
}

export type ContiguousWorkBlockSelectionCheck =
  | {
      readonly canGroup: true;
      readonly start: string;
      readonly end: string;
      readonly activeCaptureCount: number;
      readonly activeMs: number;
      readonly idleMsInside: number;
      readonly unknownMsInside: number;
    }
  | {
      readonly canGroup: false;
      readonly reason: "no-active" | "scattered" | "overlaps-existing-block";
      readonly unselectedActiveCount: number;
      readonly overlappingBlockLabel?: string;
    };

export interface RepairableLegacyCorrection {
  readonly entry: SavedTimelineEntry;
  readonly hiddenSpan: HiddenTimelineSpan;
}

function assertValidBlockRange(startIso: string, endIso: string): {
  readonly startMs: number;
  readonly endMs: number;
} {
  const startMs = parseIsoInstantMs(startIso);
  const endMs = parseIsoInstantMs(endIso);
  assertValidHalfOpenInterval({ startMs, endMs });
  return { startMs, endMs };
}

export function sortWorkBlocks(
  blocks: readonly CapturedWorkBlock[],
): CapturedWorkBlock[] {
  return [...blocks].sort(
    (left, right) =>
      parseIsoInstantMs(left.start) - parseIsoInstantMs(right.start) ||
      parseIsoInstantMs(left.end) - parseIsoInstantMs(right.end) ||
      compareLexicographically(left.id, right.id),
  );
}

export function findConflictingWorkBlocks(
  workBlocks: readonly CapturedWorkBlock[],
  deviceId: string,
  startIso: string,
  endIso: string,
  excludeBlockId?: string,
): CapturedWorkBlock[] {
  const { startMs, endMs } = assertValidBlockRange(startIso, endIso);
  const overlapping: CapturedWorkBlock[] = [];
  for (const block of workBlocks) {
    if (block.deviceId !== deviceId || block.id === excludeBlockId) {
      continue;
    }
    const existing = assertValidBlockRange(block.start, block.end);
    if (existing.startMs < endMs && existing.endMs > startMs) {
      overlapping.push(block);
    }
  }
  return sortWorkBlocks(overlapping);
}

export function assertNonOverlappingDeviceWorkBlocks(
  workBlocks: readonly CapturedWorkBlock[],
  deviceId: string,
): void {
  const deviceBlocks = workBlocks
    .filter((block) => block.deviceId === deviceId)
    .map((block) => ({ block, ...assertValidBlockRange(block.start, block.end) }))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);

  for (let index = 1; index < deviceBlocks.length; index += 1) {
    const prev = deviceBlocks[index - 1];
    const curr = deviceBlocks[index];
    if (prev !== undefined && curr !== undefined && curr.startMs < prev.endMs) {
      throw new RangeError(
        `Captured work blocks "${prev.block.id}" and "${curr.block.id}" overlap on device "${deviceId}".`,
      );
    }
  }
}

/**
 * Slices active observed spans intersecting `[startMs, endMs)` and computes their
 * deterministic evidence fingerprint.
 */
export function computeEvidenceFingerprintForRange(
  observedSpans: readonly ObservedTimelineSpan[],
  startMs: number,
  endMs: number,
): EvidenceFingerprint {
  const rawSlices: {
    startMs: number;
    endMs: number;
    sources: ActiveObservedSpan["sources"][number][];
  }[] = [];
  for (const span of observedSpans) {
    if (span.kind !== "active") {
      continue;
    }
    const s = Math.max(parseIsoInstantMs(span.start), startMs);
    const e = Math.min(parseIsoInstantMs(span.end), endMs);
    if (e <= s) {
      continue;
    }
    const sources = span.sources.filter((src) => {
      const srcStart = parseIsoInstantMs(src.start);
      const srcEnd = parseIsoInstantMs(src.end);
      return srcEnd > s && srcStart < e;
    });
    const prev = rawSlices[rawSlices.length - 1];
    // Coalesce contiguous active slices so rule-induced span splitting never changes captureCount!
    if (prev !== undefined && prev.endMs === s) {
      prev.endMs = e;
      for (const src of sources) {
        prev.sources.push(src);
      }
    } else {
      rawSlices.push({ startMs: s, endMs: e, sources: [...sources] });
    }
  }
  const matching: Pick<ActiveObservedSpan, "start" | "end" | "durationMs" | "sources">[] =
    rawSlices.map((slice) => ({
      start: new Date(slice.startMs).toISOString(),
      end: new Date(slice.endMs).toISOString(),
      durationMs: slice.endMs - slice.startMs,
      sources: slice.sources,
    }));
  return computeEvidenceFingerprint(matching);
}

/**
 * Evaluates whether underlying Observed evidence inside a Work Block matches the
 * fingerprint saved when the block was created or last edited.
 * Returns `"outside-range"` if the block extends beyond the queried window to avoid
 * false drift alerts on midnight-crossing blocks viewed on a single day.
 */
export function computeWorkBlockDriftStatus(
  block: Pick<CapturedWorkBlock, "start" | "end" | "evidenceFingerprint">,
  observedSpans: readonly ObservedTimelineSpan[],
  rangeStartMs: number,
  rangeEndMs: number,
): WorkBlockDriftStatus {
  if (block.evidenceFingerprint === null) {
    return "none";
  }
  const { startMs, endMs } = assertValidBlockRange(block.start, block.end);
  if (startMs < rangeStartMs || endMs > rangeEndMs) {
    return "outside-range";
  }
  const live = computeEvidenceFingerprintForRange(observedSpans, startMs, endMs);
  if (live.activeMs === 0) {
    return "missing";
  }
  const saved = block.evidenceFingerprint;
  if (
    live.digest !== saved.digest ||
    live.activeMs !== saved.activeMs ||
    live.firstStart !== saved.firstStart ||
    live.lastEnd !== saved.lastEnd
  ) {
    return "changed";
  }
  return "matched";
}

/**
 * Counts interval-level `SpanFieldOverride` exceptions intersecting `[startIso, endIso)`.
 * Used to preview `"Replaces N interval exceptions"` on whole-block updates and
 * `"N interval exceptions stay"` on block deletion.
 */
export function countIntervalOverridesInRange(
  fieldOverrides: readonly SpanFieldOverride[],
  deviceId: string,
  startIso: string,
  endIso: string,
): WorkBlockExceptionCounts {
  const { startMs, endMs } = assertValidBlockRange(startIso, endIso);
  let projectCount = 0;
  let categoryCount = 0;
  let totalCount = 0;

  for (const override of fieldOverrides) {
    if (override.deviceId !== deviceId) {
      continue;
    }
    const oStart = parseIsoInstantMs(override.start);
    const oEnd = parseIsoInstantMs(override.end);
    if (oEnd <= startMs || oStart >= endMs) {
      continue;
    }
    if (!override.projectOverridden && !override.categoryOverridden) {
      continue;
    }
    totalCount += 1;
    if (override.projectOverridden) {
      projectCount += 1;
    }
    if (override.categoryOverridden) {
      categoryCount += 1;
    }
  }

  return { projectCount, categoryCount, totalCount };
}

export function validateSplitWorkBlock(
  block: Pick<CapturedWorkBlock, "start" | "end">,
  splitAtIso: string,
): SplitWorkBlockValidation {
  const { startMs, endMs } = assertValidBlockRange(block.start, block.end);
  if (endMs - startMs < 2) {
    return { ok: false, message: "Work Block is too short to split." };
  }
  let splitMs: number;
  try {
    splitMs = parseIsoInstantMs(splitAtIso);
  } catch {
    return { ok: false, message: "Split time must be a valid date and time." };
  }
  if (splitMs <= startMs || splitMs >= endMs) {
    return {
      ok: false,
      message: "Split time must fall strictly between the Work Block's start and end times.",
    };
  }
  return {
    ok: true,
    splitAtIso: new Date(splitMs).toISOString(),
    firstDurationMs: splitMs - startMs,
    secondDurationMs: endMs - splitMs,
  };
}

/**
 * Evaluates whether two Work Blocks on the same device can be merged.
 * Unlike claimed entries, merging Work Blocks across idle or unknown breaks is explicitly
 * supported because underlying idle/unknown gaps remain non-active evidence.
 */
export function checkWorkBlockMergeEligibility(
  first: CapturedWorkBlock,
  second: CapturedWorkBlock,
  allDeviceBlocks: readonly CapturedWorkBlock[],
  editedSpans?: readonly EditedTimelineSpan[],
): MergeWorkBlocksEligibility {
  const reasons: string[] = [];
  if (first.id === second.id) {
    reasons.push("Choose two different Work Blocks to merge.");
  }
  if (first.deviceId !== second.deviceId) {
    reasons.push("Work Blocks belong to different devices and cannot be merged.");
  }
  const firstRange = assertValidBlockRange(first.start, first.end);
  const secondRange = assertValidBlockRange(second.start, second.end);
  const [earlier, earlierRange, later, laterRange] =
    firstRange.startMs <= secondRange.startMs
      ? [first, firstRange, second, secondRange]
      : [second, secondRange, first, firstRange];

  if (earlierRange.endMs > laterRange.startMs && first.id !== second.id) {
    reasons.push("Work Blocks overlap and cannot be merged.");
  }

  for (const candidate of allDeviceBlocks) {
    if (
      candidate.deviceId !== earlier.deviceId ||
      candidate.id === earlier.id ||
      candidate.id === later.id
    ) {
      continue;
    }
    const candRange = assertValidBlockRange(candidate.start, candidate.end);
    if (candRange.startMs < laterRange.endMs && candRange.endMs > earlierRange.startMs) {
      const label = candidate.label.trim().length > 0 ? `"${candidate.label}"` : "an unlabeled block";
      reasons.push(`Another Work Block (${label}) falls between these blocks.`);
      break;
    }
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  const eLabel = earlier.label.trim();
  const lLabel = later.label.trim();
  const eNote = earlier.note.trim();
  const lNote = later.note.trim();
  const labelsDiffer = eLabel.length > 0 && lLabel.length > 0 && eLabel !== lLabel;
  const notesDiffer = eNote.length > 0 && lNote.length > 0 && eNote !== lNote;
  const projectsDiffer =
    earlier.projectMode !== later.projectMode || earlier.projectId !== later.projectId;
  const categoriesDiffer =
    earlier.categoryMode !== later.categoryMode || earlier.categoryId !== later.categoryId;
  const hiddenDiffers = earlier.hidden !== later.hidden;

  const notePlan = planMergedWorkBlockNote(earlier.note, later.note);

  let interveningActiveMs = 0;
  let interveningActiveCount = 0;
  if (editedSpans !== undefined && laterRange.startMs > earlierRange.endMs) {
    for (const span of editedSpans) {
      if (span.kind !== "active" && span.kind !== "manual-entry") {
        continue;
      }
      const s = Math.max(parseIsoInstantMs(span.start), earlierRange.endMs);
      const e = Math.min(parseIsoInstantMs(span.end), laterRange.startMs);
      if (e > s) {
        interveningActiveMs += e - s;
        interveningActiveCount += 1;
      }
    }
  }

  return {
    ok: true,
    earlier,
    later,
    mergedStart: earlier.start,
    mergedEnd: later.end,
    gapMs: Math.max(0, laterRange.startMs - earlierRange.endMs),
    suggestedLabel: eLabel.length > 0 ? eLabel : lLabel,
    suggestedNote: notePlan.ok ? notePlan.note : earlier.note,
    combinedNoteExceedsLimit: !notePlan.ok,
    combinedNoteLength: notePlan.ok ? notePlan.note.length : notePlan.combinedLength,
    labelsDiffer,
    notesDiffer,
    projectsDiffer,
    categoriesDiffer,
    hiddenDiffers,
    interveningActiveMs,
    interveningActiveCount,
  };
}

/**
 * Previews the exact active-time delta and attribution impact of converting a
 * Captured Work Block into a claimed `manual` SavedTimelineEntry covering `[start, end)`.
 * Separates `activeCapturedMs` (affected by hiding) from `claimedEntryMs` (never affected by hiding).
 */
export function previewConvertWorkBlockToClaimedEntry(
  block: Pick<CapturedWorkBlock, "start" | "end">,
  editedSpans: readonly EditedTimelineSpan[],
): ConvertWorkBlockPreview {
  const { startMs, endMs } = assertValidBlockRange(block.start, block.end);
  const claimedDurationMs = endMs - startMs;

  let activeCapturedMs = 0;
  let claimedEntryMs = 0;
  let idleMsClaimed = 0;
  let unknownMsClaimed = 0;
  let hiddenMsClaimed = 0;
  const tools = new Set<string>();

  for (const span of editedSpans) {
    const s = Math.max(parseIsoInstantMs(span.start), startMs);
    const e = Math.min(parseIsoInstantMs(span.end), endMs);
    const overlap = e - s;
    if (overlap <= 0) {
      continue;
    }
    if (span.kind === "active") {
      activeCapturedMs += overlap;
      tools.add(span.site ?? span.app);
    } else if (span.kind === "manual-entry") {
      claimedEntryMs += overlap;
    } else if (span.kind === "idle") {
      idleMsClaimed += overlap;
    } else if (span.kind === "unknown") {
      unknownMsClaimed += overlap;
    } else {
      hiddenMsClaimed += overlap;
    }
  }

  const blockActiveMs = activeCapturedMs + claimedEntryMs;

  return {
    blockStart: block.start,
    blockEnd: block.end,
    activeCapturedMs,
    claimedEntryMs,
    blockActiveMs,
    claimedDurationMs,
    activeDeltaMs: claimedDurationMs - blockActiveMs,
    idleMsClaimed,
    unknownMsClaimed,
    hiddenMsClaimed,
    affectedTools: [...tools].sort(compareLexicographically),
    losesAttribution: tools.size > 0,
  };
}

/**
 * Snaps a candidate range `[rangeStartMs, rangeEndMs)` inward to the exact bounds
 * of the first and last active captured spans intersecting it.
 */
export function snapRangeToActiveEvidence(
  spans: readonly (EditedTimelineSpan | ObservedTimelineSpan)[],
  rangeStartMs: number,
  rangeEndMs: number,
): { readonly start: string; readonly end: string; readonly activeCaptureCount: number } | null {
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = Number.NEGATIVE_INFINITY;
  let count = 0;

  for (const span of spans) {
    if (span.kind !== "active") {
      continue;
    }
    const s = parseIsoInstantMs(span.start);
    const e = parseIsoInstantMs(span.end);
    if (e <= rangeStartMs || s >= rangeEndMs) {
      continue;
    }
    count += 1;
    if (s < minStart) minStart = s;
    if (e > maxEnd) maxEnd = e;
  }

  if (count === 0 || !Number.isFinite(minStart) || !Number.isFinite(maxEnd) || maxEnd <= minStart) {
    return null;
  }

  return {
    start: new Date(minStart).toISOString(),
    end: new Date(maxEnd).toISOString(),
    activeCaptureCount: count,
  };
}

/**
 * Verifies whether a multi-selected set of Day Intervals spans a contiguous active
 * stretch eligible for **"Group as Work Block"** (allowing idle/unknown gaps inside,
 * while rejecting scattered selections that skip unselected active captures in between
 * or overlap an existing Captured Work Block).
 */
export function checkSelectionContiguityForWorkBlock(input: {
  readonly selectedSpans: readonly EditedTimelineSpan[];
  readonly allDaySpans: readonly EditedTimelineSpan[];
  readonly existingWorkBlocks: readonly CapturedWorkBlock[];
  readonly deviceId: string;
}): ContiguousWorkBlockSelectionCheck {
  const selectedActive = input.selectedSpans.filter(
    (span): span is ActiveObservedSpan => span.kind === "active",
  );
  if (selectedActive.length === 0) {
    return { canGroup: false, reason: "no-active", unselectedActiveCount: 0 };
  }

  let minStartMs = Number.POSITIVE_INFINITY;
  let maxEndMs = Number.NEGATIVE_INFINITY;
  let activeMs = 0;
  const selectedKeys = new Set<string>();

  for (const span of selectedActive) {
    const s = parseIsoInstantMs(span.start);
    const e = parseIsoInstantMs(span.end);
    if (s < minStartMs) minStartMs = s;
    if (e > maxEndMs) maxEndMs = e;
    activeMs += span.durationMs;
    selectedKeys.add(`${String(s)}:${String(e)}`);
  }

  let unselectedActiveCount = 0;
  let idleMsInside = 0;
  let unknownMsInside = 0;

  for (const span of input.allDaySpans) {
    const s = parseIsoInstantMs(span.start);
    const e = parseIsoInstantMs(span.end);
    if (e <= minStartMs || s >= maxEndMs) {
      continue;
    }
    if (span.kind === "active") {
      if (!selectedKeys.has(`${String(s)}:${String(e)}`)) {
        unselectedActiveCount += 1;
      }
    } else if (span.kind === "idle") {
      idleMsInside += Math.min(e, maxEndMs) - Math.max(s, minStartMs);
    } else if (span.kind === "unknown") {
      unknownMsInside += Math.min(e, maxEndMs) - Math.max(s, minStartMs);
    }
  }

  if (unselectedActiveCount > 0) {
    return { canGroup: false, reason: "scattered", unselectedActiveCount };
  }

  const startIso = new Date(minStartMs).toISOString();
  const endIso = new Date(maxEndMs).toISOString();
  const overlapping = findConflictingWorkBlocks(
    input.existingWorkBlocks,
    input.deviceId,
    startIso,
    endIso,
  );
  const firstOverlap = overlapping[0];
  if (firstOverlap !== undefined) {
    return {
      canGroup: false,
      reason: "overlaps-existing-block",
      unselectedActiveCount: 0,
      ...(firstOverlap.label.trim().length > 0
        ? { overlappingBlockLabel: firstOverlap.label.trim() }
        : {}),
    };
  }

  return {
    canGroup: true,
    start: startIso,
    end: endIso,
    activeCaptureCount: selectedActive.length,
    activeMs,
    idleMsInside,
    unknownMsInside,
  };
}

/**
 * Subtracts existing Work Blocks on `deviceId` from active captured runs inside `clipRanges`,
 * returning each contiguous unclaimed active stretch eligible for creating a new Work Block
 * (e.g. in a Week Overview half-hour drawer that also touches another Work Block).
 */
export function findUnclaimedActiveRunsInRange(input: {
  readonly spans: readonly EditedTimelineSpan[];
  readonly workBlocks: readonly CapturedWorkBlock[];
  readonly deviceId: string;
  readonly clipRanges: readonly { readonly startMs: number; readonly endMs: number }[];
}): UnclaimedActiveRun[] {
  const deviceBlocks = sortWorkBlocks(
    input.workBlocks.filter((b) => b.deviceId === input.deviceId),
  ).map((b) => ({ startMs: parseIsoInstantMs(b.start), endMs: parseIsoInstantMs(b.end) }));

  // Subtract deviceBlocks from clipRanges -> freeWindows
  const freeWindows: { readonly startMs: number; readonly endMs: number }[] = [];
  for (const clip of input.clipRanges) {
    if (clip.endMs <= clip.startMs) continue;
    let cursor = clip.startMs;
    for (const blk of deviceBlocks) {
      if (blk.endMs <= cursor) continue;
      if (blk.startMs >= clip.endMs) break;
      if (blk.startMs > cursor) {
        freeWindows.push({ startMs: cursor, endMs: Math.min(blk.startMs, clip.endMs) });
      }
      cursor = Math.max(cursor, blk.endMs);
    }
    if (cursor < clip.endMs) {
      freeWindows.push({ startMs: cursor, endMs: clip.endMs });
    }
  }

  const runs: UnclaimedActiveRun[] = [];
  for (const win of freeWindows) {
    let minStart = Number.POSITIVE_INFINITY;
    let maxEnd = Number.NEGATIVE_INFINITY;
    let activeMs = 0;
    let captureCount = 0;
    for (const span of input.spans) {
      if (span.kind !== "active") continue;
      const s = Math.max(parseIsoInstantMs(span.start), win.startMs);
      const e = Math.min(parseIsoInstantMs(span.end), win.endMs);
      if (e <= s) continue;
      if (s < minStart) minStart = s;
      if (e > maxEnd) maxEnd = e;
      activeMs += e - s;
      captureCount += 1;
    }
    if (captureCount > 0 && Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart) {
      runs.push({
        start: new Date(minStart).toISOString(),
        end: new Date(maxEnd).toISOString(),
        activeMs,
        captureCount,
      });
    }
  }
  return runs;
}

function anchorsMatchConfirmedActiveObserved(
  anchors: readonly SourceAnchor[],
  observed: ReconstructedObservedTimeline,
  entryStartMs: number,
  entryEndMs: number,
): boolean {
  if (anchors.length === 0 || entryEndMs <= entryStartMs) {
    return false;
  }
  // Only confirmed ACTIVE Observed spans satisfy safe one-click repair (never `unknown`!).
  const sourceMap = new Map<string, { readonly startMs: number; readonly endMs: number }>();
  let confirmedActiveOverlapMs = 0;
  for (const span of observed.spans) {
    if (span.kind !== "active") {
      continue;
    }
    const overlapStart = Math.max(parseIsoInstantMs(span.start), entryStartMs);
    const overlapEnd = Math.min(parseIsoInstantMs(span.end), entryEndMs);
    if (overlapEnd > overlapStart) {
      confirmedActiveOverlapMs += overlapEnd - overlapStart;
    }
    for (const src of span.sources) {
      sourceMap.set(`${src.bucketId}\0${src.eventId}`, {
        startMs: parseIsoInstantMs(src.originalStart),
        endMs: parseIsoInstantMs(src.originalEnd),
      });
    }
  }
  // Require 100% confirmed active coverage so one-click repair never decreases Edited active time.
  if (confirmedActiveOverlapMs !== entryEndMs - entryStartMs) {
    return false;
  }
  const rangeStartMs = parseIsoInstantMs(observed.rangeStart);
  const rangeEndMs = parseIsoInstantMs(observed.rangeEnd);
  let sawInRange = false;
  for (const anchor of anchors) {
    const aStart = parseIsoInstantMs(anchor.originalStart);
    const aEnd = parseIsoInstantMs(anchor.originalEnd);
    if (aStart >= rangeEndMs || aEnd <= rangeStartMs) {
      continue;
    }
    sawInRange = true;
    const found = sourceMap.get(`${anchor.bucketId}\0${anchor.eventId}`);
    if (found === undefined || found.startMs !== aStart || found.endMs !== aEnd) {
      return false;
    }
  }
  return sawInRange;
}

/**
 * Identifies legacy label-only `correction` entries eligible for safe one-click repair
 * into `CapturedWorkBlock`s (restoring 100% app/site attribution):
 * - `entry.kind === "correction"` with non-null `hiddenSpanId`
 * - linked `HiddenTimelineSpan` exists with identical `[start, end)` bounds
 * - all in-range source anchors still match the Observed evidence (`matched`)
 * - does not overlap an existing `CapturedWorkBlock` or another candidate in the batch
 */
export function findRepairableLegacyCorrections(input: {
  readonly deviceId: string;
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly observed: ReconstructedObservedTimeline;
  readonly existingWorkBlocks: readonly CapturedWorkBlock[];
}): RepairableLegacyCorrection[] {
  const hiddenById = new Map(
    input.hiddenSpans
      .filter((span) => span.deviceId === input.deviceId)
      .map((span) => [span.id, span]),
  );

  const candidates: RepairableLegacyCorrection[] = [];
  const plannedRanges: { readonly startMs: number; readonly endMs: number }[] = [];

  const sortedEntries = [...input.entries]
    .filter((entry) => entry.deviceId === input.deviceId)
    .sort(
      (a, b) =>
        parseIsoInstantMs(a.start) - parseIsoInstantMs(b.start) ||
        compareLexicographically(a.id, b.id),
    );

  for (const entry of sortedEntries) {
    if (entry.kind !== "correction" || entry.hiddenSpanId === null) {
      continue;
    }
    const linkedHidden = hiddenById.get(entry.hiddenSpanId);
    if (linkedHidden === undefined) {
      continue;
    }
    const entryStartMs = parseIsoInstantMs(entry.start);
    const entryEndMs = parseIsoInstantMs(entry.end);
    const hiddenStartMs = parseIsoInstantMs(linkedHidden.start);
    const hiddenEndMs = parseIsoInstantMs(linkedHidden.end);
    if (entryStartMs !== hiddenStartMs || entryEndMs !== hiddenEndMs) {
      continue;
    }
    if (!anchorsMatchConfirmedActiveObserved(entry.sourceAnchors, input.observed, entryStartMs, entryEndMs)) {
      continue;
    }
    if (
      findConflictingWorkBlocks(
        input.existingWorkBlocks,
        input.deviceId,
        entry.start,
        entry.end,
      ).length > 0
    ) {
      continue;
    }
    if (plannedRanges.some((r) => r.startMs < entryEndMs && r.endMs > entryStartMs)) {
      continue;
    }
    plannedRanges.push({ startMs: entryStartMs, endMs: entryEndMs });
    candidates.push({ entry, hiddenSpan: linkedHidden });
  }

  return candidates;
}
