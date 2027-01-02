import { useMemo } from "react";
import type { CapturedWorkBlockV1, CategoryV1, EditedTimelineSpanV1, ProjectV1 } from "../../contracts/index.ts";
import {
  checkSelectionContiguityForWorkBlock,
  isFoldedGap,
  planRangeSelection,
  reviewLabel,
  selectionBands,
  stripClock,
  stripSpanBounds,
} from "../../domain/index.ts";
import { BatchAssignControls } from "./BatchAssignControls.tsx";
import batchCss from "./BatchAssignControls.module.css";
import {
  getTimelineRowKey,
  isSpanSelectedInDay,
  type DaySelection,
} from "./daySelection.ts";
import type { TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

export interface SelectionBatchBarProps {
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly selection: DaySelection;
  readonly foldBelowMs?: number;
  readonly selectedInterval?: SelectedIntervalRef | null | undefined;
  readonly workBlocks: readonly CapturedWorkBlockV1[];
  readonly deviceId: string;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly zone: string;
  readonly localDate: string;
  readonly editHandlers: TimelineCardEditHandlers;
  readonly onClear: () => void;
  readonly testId: string;
}

/**
 * The sticky Intervals bar that assigns the intervals selected on Day, whether they were ticked in the list
 * or picked on the strip.
 */
export function SelectionBatchBar({
  spans,
  selection,
  foldBelowMs = 0,
  selectedInterval = null,
  workBlocks,
  deviceId,
  projects,
  categories,
  zone,
  localDate,
  editHandlers,
  onClear,
  testId,
}: SelectionBatchBarProps) {
  const selectedSpans = useMemo(
    () =>
      selection.size === 0
        ? []
        : spans.filter(
            (span) =>
              (!isFoldedGap(span, foldBelowMs) ||
                isSpanSelectedInDay(span, localDate, selectedInterval)) &&
              selection.has(getTimelineRowKey(span)),
          ),
    [selection, spans, foldBelowMs, localDate, selectedInterval],
  );
  const plan = useMemo(
    () => planRangeSelection({ spans: selectedSpans, contextSpans: spans }),
    [selectedSpans, spans],
  );
  const includedEntryIds = useMemo(() => new Set(plan.entries.map((entry) => entry.entryId)), [plan]);

  // The selection is one stretch when its intervals follow each other with only unrecorded time,
  // watcher seams or folded gaps between them.
  const stretch = useMemo(() => {
    if (selection.size === 0) return null;
    const bands = selectionBands(stripSpanBounds(spans, foldBelowMs), (index) => {
      const span = spans[index];
      return span !== undefined && selection.has(getTimelineRowKey(span));
    });
    return bands.length === 1 ? bands[0] ?? null : null;
  }, [selection, spans, foldBelowMs]);
  const stretchLabel = stretch === null
    ? null
    : `${stripClock(stretch.startMs, zone, localDate)} – ${stripClock(stretch.endMs, zone, localDate, "end")}`;

  const first = selectedSpans[0];
  const countLabel =
    selectedSpans.length === 1 && first !== undefined
      ? `1 selected interval (${reviewLabel(first)})`
      : `${String(selectedSpans.length)} selected intervals`;
  const scopeLabel = stretchLabel !== null && selectedSpans.length > 1 ? `${countLabel}, ${stretchLabel}` : countLabel;

  const groupContiguity = useMemo(
    () =>
      selectedSpans.length > 0 && editHandlers.onOpenWorkBlockEditor !== undefined
        ? checkSelectionContiguityForWorkBlock({
            selectedSpans,
            allDaySpans: spans,
            existingWorkBlocks: workBlocks,
            deviceId,
          })
        : null,
    [selectedSpans, editHandlers, spans, workBlocks, deviceId],
  );

  if (selectedSpans.length === 0) return null;

  const groupAsBlockNote =
    groupContiguity !== null && !groupContiguity.canGroup
      ? groupContiguity.reason === "scattered"
        ? `Scattered selection (${String(groupContiguity.unselectedActiveCount)} unselected active ${groupContiguity.unselectedActiveCount === 1 ? "capture" : "captures"} in between): batch-assign works as-is; select contiguous captures to group as a Work Block.`
        : groupContiguity.reason === "overlaps-existing-block"
          ? "Selection overlaps an existing Work Block; use batch assign here or edit the block from Sessions."
          : undefined
      : undefined;

  // With no app, site or entry to assign, idle, unknown or hidden time can still become an entry, as its row offers.
  const canAddEntry =
    stretch !== null && stretchLabel !== null && plan.activeRuns.length === 0 && plan.entries.length === 0 &&
    stretch.endMs - stretch.startMs >= 1000;
  const groupAction =
    groupContiguity?.canGroup === true && editHandlers.onOpenWorkBlockEditor !== undefined ? (
      <button
        type="button"
        className={batchCss.secondaryButton}
        disabled={editHandlers.isMutating}
        onClick={(event) =>
          editHandlers.onOpenWorkBlockEditor?.(event.currentTarget, {
            mode: "create",
            originLabel: `From ${scopeLabel}`,
            startIso: groupContiguity.start,
            endIso: groupContiguity.end,
          })
        }
      >
        Group as Work Block
      </button>
    ) : null;
  const addEntryAction = canAddEntry ? (
    <button
      type="button"
      className={batchCss.secondaryButton}
      aria-label={`Add entry for ${stretchLabel.replace(" – ", " to ")}`}
      disabled={editHandlers.isMutating}
      onClick={(event) =>
        editHandlers.onCreateFromSpan(event.currentTarget, {
          originLabel: `From ${stretchLabel}`,
          suggestedLabel: "",
          startIso: new Date(stretch.startMs).toISOString(),
          endIso: new Date(stretch.endMs).toISOString(),
        })
      }
    >
      Add entry
    </button>
  ) : null;

  return (
    <BatchAssignControls
      heading="Batch assign selected intervals"
      scopeLabel={scopeLabel}
      variant="sticky"
      plan={plan}
      contextSpans={spans}
      projects={projects}
      categories={categories}
      isMutating={editHandlers.isMutating}
      includedEntryIds={includedEntryIds}
      selectedRowCount={selectedSpans.length}
      testId={testId}
      {...(groupAsBlockNote !== undefined ? { extraNote: groupAsBlockNote } : {})}
      {...(groupAction !== null || addEntryAction !== null
        ? { extraActions: <>{groupAction}{addEntryAction}</> }
        : {})}
      onApply={(submission) => editHandlers.onBatchAssign(submission)}
      onClearSelection={onClear}
    />
  );
}
