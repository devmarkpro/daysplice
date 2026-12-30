import {
  classifyCorrectionReason,
  findConflictingEntries,
  type EntryConflictSummary,
  type SavedTimelineEntry,
} from "./editedTimeline.ts";
import { assertValidHalfOpenInterval } from "./interval.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";

export type TimelineGestureKind = "move" | "resize-start" | "resize-end";

export const DEFAULT_GESTURE_SNAP_MS = 5 * 60_000;
export const FINE_GESTURE_SNAP_MS = 60_000;
export const DEFAULT_GESTURE_MIN_DURATION_MS = 5 * 60_000;
export const MIN_SHORT_BLOCK_DURATION_MS = 60_000;
export const GESTURE_PX_PER_5_MIN = 12;

export interface TimelineGesturePreview {
  readonly kind: TimelineGestureKind;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly nextStart: string;
  readonly nextEnd: string;
  readonly durationMs: number;
  readonly deltaMs: number;
  readonly snapMs: number;
  readonly crossesMidnightBefore: boolean;
  readonly crossesMidnightAfter: boolean;
  readonly conflicts: readonly EntryConflictSummary[];
  readonly changed: boolean;
  readonly correctionReason: "moved" | "resized";
}

export interface ComputeTimelineGestureInput {
  readonly kind: TimelineGestureKind;
  readonly originalStartIso: string;
  readonly originalEndIso: string;
  readonly rawDeltaMs: number;
  readonly snapMs?: number;
  readonly minDurationMs?: number;
  readonly dayRangeStartIso: string;
  readonly dayRangeEndIso: string;
  readonly deviceId: string;
  readonly savedEntries: readonly SavedTimelineEntry[];
  readonly excludeEntryId?: string;
}

/**
 * Converts a pointer drag vertical displacement (including any viewport/window scroll
 * delta accumulated during the drag) into raw elapsed milliseconds.
 */
export function pointerDeltaPxToRawMs(
  deltaPx: number,
  pxPerFiveMinutes: number = GESTURE_PX_PER_5_MIN,
): number {
  if (!Number.isFinite(deltaPx) || !Number.isFinite(pxPerFiveMinutes) || pxPerFiveMinutes <= 0) {
    return 0;
  }
  return (deltaPx / pxPerFiveMinutes) * DEFAULT_GESTURE_SNAP_MS;
}

/**
 * Snaps a raw millisecond offset to the nearest multiple of `snapMs`.
 * Always normalizes `-0` to `0`.
 */
export function snapDeltaMs(rawDeltaMs: number, snapMs: number = DEFAULT_GESTURE_SNAP_MS): number {
  if (!Number.isFinite(rawDeltaMs) || !Number.isFinite(snapMs) || snapMs <= 0) {
    return 0;
  }
  const snapped = Math.round(rawDeltaMs / snapMs) * snapMs;
  return snapped === 0 ? 0 : snapped;
}

/**
 * Computes a deterministic move or edge-resize preview from pure half-open instants.
 * - `move` preserves exact original duration (even for very short sub-minute blocks).
 * - `resize-start` and `resize-end` clamp duration to a positive minimum so end > start always holds.
 * - Allows crossing local midnight into the previous or next calendar day and reports flags explicitly.
 * - Detects competing saved entries on the same device before release.
 */
export function computeTimelineGesturePreview(
  input: ComputeTimelineGestureInput,
): TimelineGesturePreview {
  const originalStartMs = parseIsoInstantMs(input.originalStartIso);
  const originalEndMs = parseIsoInstantMs(input.originalEndIso);
  assertValidHalfOpenInterval({ startMs: originalStartMs, endMs: originalEndMs });

  const dayStartMs = parseIsoInstantMs(input.dayRangeStartIso);
  const dayEndMs = parseIsoInstantMs(input.dayRangeEndIso);
  assertValidHalfOpenInterval({ startMs: dayStartMs, endMs: dayEndMs });

  const snapMs =
    input.snapMs !== undefined && Number.isFinite(input.snapMs) && input.snapMs > 0
      ? input.snapMs
      : DEFAULT_GESTURE_SNAP_MS;

  const originalDurationMs = originalEndMs - originalStartMs;
  const requestedMinDurationMs = input.minDurationMs ?? DEFAULT_GESTURE_MIN_DURATION_MS;
  // Keep resize clamping safe for very short blocks (< 5m, < 60s, and sub-second fragments)
  // and honor fine 1m snaps so grabbing a short block never inflates it without a drag.
  const minFloorMs = Math.min(originalDurationMs, 1000);
  const effectiveMinDurationMs = Math.max(
    minFloorMs,
    Math.min(
      requestedMinDurationMs,
      originalDurationMs,
      Math.max(MIN_SHORT_BLOCK_DURATION_MS, snapMs),
    ),
  );

  const snapped = snapDeltaMs(input.rawDeltaMs, snapMs);

  let nextStartMs: number;
  let nextEndMs: number;

  if (snapped === 0) {
    nextStartMs = originalStartMs;
    nextEndMs = originalEndMs;
  } else if (input.kind === "move") {
    nextStartMs = originalStartMs + snapped;
    nextEndMs = originalEndMs + snapped;
  } else if (input.kind === "resize-start") {
    const maxStartMs = originalEndMs - effectiveMinDurationMs;
    nextStartMs = Math.min(originalStartMs + snapped, maxStartMs);
    nextEndMs = originalEndMs;
  } else {
    const minEndMs = originalStartMs + effectiveMinDurationMs;
    nextStartMs = originalStartMs;
    nextEndMs = Math.max(originalEndMs + snapped, minEndMs);
  }

  assertValidHalfOpenInterval({ startMs: nextStartMs, endMs: nextEndMs });

  const originalStart = new Date(originalStartMs).toISOString();
  const originalEnd = new Date(originalEndMs).toISOString();
  const nextStart = new Date(nextStartMs).toISOString();
  const nextEnd = new Date(nextEndMs).toISOString();

  const colliding = findConflictingEntries(
    input.savedEntries,
    input.deviceId,
    nextStart,
    nextEnd,
    input.excludeEntryId,
  );
  const conflicts: EntryConflictSummary[] = colliding.map((entry) => ({
    entryId: entry.id,
    label: entry.label,
    start: entry.start,
    end: entry.end,
  }));

  const appliedDeltaMs =
    input.kind === "resize-end" ? nextEndMs - originalEndMs : nextStartMs - originalStartMs;

  return {
    kind: input.kind,
    originalStart,
    originalEnd,
    nextStart,
    nextEnd,
    durationMs: nextEndMs - nextStartMs,
    deltaMs: appliedDeltaMs,
    snapMs,
    crossesMidnightBefore: nextStartMs < dayStartMs,
    crossesMidnightAfter: nextEndMs > dayEndMs,
    conflicts,
    changed: nextStartMs !== originalStartMs || nextEndMs !== originalEndMs,
    correctionReason: classifyCorrectionReason(originalStart, originalEnd, nextStart, nextEnd),
  };
}

/**
 * Computes the chronological insertion index (`0..spans.length`) in the timeline list
 * where a previewed gesture edge or destination will land.
 * - `resize-start` anchors to the moved start edge (at or above `draggedIndex`).
 * - `resize-end` anchors to the moved end edge (at or below `draggedIndex + 1`).
 * - `move` anchors above `draggedIndex` when moving earlier and after `draggedIndex` when moving later.
 */
export function computeGestureDestinationSlotIndex(
  spans: readonly { readonly start: string }[],
  draggedIndex: number,
  kind: TimelineGestureKind,
  nextStartIso: string,
  nextEndIso: string,
): number {
  const nextStartMs = parseIsoInstantMs(nextStartIso);
  const nextEndMs = parseIsoInstantMs(nextEndIso);

  if (kind === "resize-start") {
    const limit = draggedIndex >= 0 ? Math.min(draggedIndex, spans.length) : spans.length;
    for (let index = 0; index < limit; index += 1) {
      const span = spans[index];
      if (span !== undefined && parseIsoInstantMs(span.start) >= nextStartMs) {
        return index;
      }
    }
    return limit;
  }

  if (kind === "resize-end") {
    const startIndex = draggedIndex >= 0 ? draggedIndex + 1 : 0;
    for (let index = startIndex; index < spans.length; index += 1) {
      const span = spans[index];
      if (span !== undefined && parseIsoInstantMs(span.start) >= nextEndMs) {
        return index;
      }
    }
    return spans.length;
  }

  const draggedSpan = draggedIndex >= 0 ? spans[draggedIndex] : undefined;
  const movingEarlier =
    draggedSpan !== undefined && nextStartMs < parseIsoInstantMs(draggedSpan.start);

  for (let index = 0; index < spans.length; index += 1) {
    if (!movingEarlier && index === draggedIndex) {
      continue;
    }
    const span = spans[index];
    if (span !== undefined && parseIsoInstantMs(span.start) >= nextStartMs) {
      return index;
    }
  }
  return spans.length;
}
