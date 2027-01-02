import type { EditedTimelineSpanV1 } from "../../contracts/index.ts";
import {
  getTimelineSpanContinuationGroupId,
  getTimelineSpanSelectionKey,
} from "../../domain/index.ts";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

/** The key of an Intervals row, which batch selection, gestures and expanded rows all use. */
export function getTimelineRowKey(span: EditedTimelineSpanV1): string {
  if (span.kind === "manual-entry") {
    return `manual:${span.entryId}`;
  }
  if (span.kind === "hidden") {
    return getTimelineSpanSelectionKey(span);
  }
  if (span.kind === "active") {
    return span.site !== undefined
      ? `active:${span.start}:${span.end}:${span.app}:${span.site}`
      : `active:${span.start}:${span.end}:${span.app}`;
  }
  if (span.kind === "unknown") {
    return `unknown:${span.reason}:${span.start}:${span.end}`;
  }
  return `idle:${span.start}:${span.end}`;
}

export function isSpanSelectedInDay(
  span: EditedTimelineSpanV1,
  baseLocalDate: string,
  selectedInterval: SelectedIntervalRef | null | undefined,
): boolean {
  if (selectedInterval === null || selectedInterval === undefined) {
    return false;
  }
  if (selectedInterval.localDate !== baseLocalDate) {
    return false;
  }
  const key = getTimelineSpanSelectionKey(span);
  if (key === selectedInterval.selectionKey) {
    return true;
  }
  return (
    span.kind !== "hidden" &&
    getTimelineSpanContinuationGroupId(span) === selectedInterval.continuationGroupId
  );
}

/**
 * The Intervals rows picked for a batch assignment on Day, by `getTimelineRowKey`. The Day strip and the
 * Intervals checkboxes share it, and Sessions shows it, so it lives above all three.
 */
export type DaySelection = ReadonlySet<string>;

export const EMPTY_DAY_SELECTION: DaySelection = new Set();
