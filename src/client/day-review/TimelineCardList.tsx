import { WatcherDetails } from "./WatcherDetails.tsx";
import { useTimelineCallback } from "./useTimelineCallback.ts";
import { toolIdentity } from "./toolIdentity.ts";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import {
  memo,
  startTransition,
  useEffect,
  useId,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  ActiveTimelineSpanV1,
  AnchorSourceStatusV1,
  BatchAssignEntryUpdateRequestV1,
  BatchAssignPinWorkBlockV1,
  BatchAssignRangeRequestV1,
  BatchAssignUpdateWorkBlockV1,
  CapturedWorkBlockV1,
  CategoryV1,
  EditedTimelineSpanV1,
  FieldOverrideActionV1,
  IdleTimelineSpanV1,
  IntervalSourceReferenceV1,
  ProjectV1,
  SavedTimelineEntryV1,
  SourceAnchorV1,
  UnknownTimelineSpanV1,
  UpdateWorkBlockRequestV1,
} from "../../contracts/index.ts";
import {
  canMergeSavedEntry,
  canSplitSavedEntry,
  computeGestureDestinationSlotIndex,
  DEFAULT_GESTURE_SNAP_MS,
  EMPTY_ORGANIZATION_FILTER,
  FINE_GESTURE_SNAP_MS,
  foldedGaps,
  formatDurationMs,
  formatExactDurationMs,
  formatExactLocalTimeInTimeZone,
  formatLocalDateInTimeZone,
  formatLocalDateTimePreview,
  getSpanOrganization,
  getTimelineSpanContinuationGroupId,
  getTimelineSpanSelectionKey,
  hasActiveOrganizationFilter,
  isFoldedGap,
  matchesOrganizationFilter,
  type TimelineGestureKind,
  type TimelineGesturePreview,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import {
  EMPTY_DAY_SELECTION,
  getTimelineRowKey,
  isSpanSelectedInDay,
  type DaySelection,
} from "./daySelection.ts";
import { SelectionBatchBar } from "./SelectionBatchBar.tsx";
import type { WorkBlockEditorTarget } from "./WorkBlockEditor.tsx";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";
import { getOrganizationColorStyle } from "./organizationColors.ts";
import {
  AssignmentExplanationDetails,
  OrganizationAssignmentControls,
  OrganizationTagBadges,
} from "./OrganizationControls.tsx";
import {
  useTimelineGesture,
  type ActiveTimelineGesture,
  type TimelineGestureTarget,
} from "./useTimelineGesture.ts";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

type ManualEntrySpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "manual-entry" }>;
type HiddenSpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "hidden" }>;

const MOVE_NUDGE_MS = 15 * 60_000;
const EDGE_NUDGE_MS = DEFAULT_GESTURE_SNAP_MS;

export interface TimelineCardEditHandlers {
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly isMutating: boolean;
  readonly onCreateFromSpan: (trigger: HTMLButtonElement, params: {
    readonly originLabel: string;
    readonly suggestedLabel: string;
    readonly startIso: string;
    readonly endIso: string;
    readonly targetDate?: string;
  }) => void;
  readonly onCorrectCaptured: (trigger: HTMLButtonElement, params: {
    readonly originLabel: string;
    readonly suggestedLabel: string;
    readonly anchorStart: string;
    readonly anchorEnd: string;
    readonly projectId?: string | null;
    readonly categoryId?: string | null;
    readonly sourceAnchors: readonly SourceAnchorV1[];
  }) => void;
  readonly onHideCaptured: (params: {
    readonly startIso: string;
    readonly endIso: string;
    readonly sourceAnchors: readonly SourceAnchorV1[];
  }) => void;
  readonly onEditEntry: (
    trigger: HTMLButtonElement,
    entry: SavedTimelineEntryV1,
    options?: { readonly hideNoteUntilRevealed?: boolean },
  ) => void;
  readonly onSplitEntry: (
    trigger: HTMLButtonElement,
    entry: SavedTimelineEntryV1,
    options?: { readonly hideNoteUntilRevealed?: boolean },
  ) => void;
  readonly onMergeEntry: (trigger: HTMLButtonElement, entry: SavedTimelineEntryV1) => void;
  readonly onDeleteEntry: (entryId: string) => void;
  readonly onRestoreSpan: (params: {
    readonly hiddenSpanId?: string;
    readonly entryId?: string;
  }) => void;
  readonly onUpdateEntryOrganization: (
    entryId: string,
    fields: { readonly projectId?: string | null; readonly categoryId?: string | null },
  ) => void;
  readonly onSetSpanFieldOverride: (params: {
    readonly startIso: string;
    readonly endIso: string;
    readonly project?: FieldOverrideActionV1;
    readonly category?: FieldOverrideActionV1;
    readonly sourceAnchors: readonly SourceAnchorV1[];
  }) => void;
  readonly onBatchAssign: (params: {
    readonly ranges: readonly BatchAssignRangeRequestV1[];
    readonly entryUpdates?: readonly BatchAssignEntryUpdateRequestV1[];
    readonly pinWorkBlock?: BatchAssignPinWorkBlockV1;
    readonly updateWorkBlock?: BatchAssignUpdateWorkBlockV1;
    readonly successMessage?: string;
  }) => void;
  readonly onOpenWorkBlockEditor?: (
    trigger: HTMLButtonElement,
    target: WorkBlockEditorTarget,
  ) => void;
  readonly onUpdateWorkBlock?: (
    blockId: string,
    request: Omit<UpdateWorkBlockRequestV1, "expectedRevision">,
    successMessage?: string,
  ) => void;
  readonly onRepairCorrections?: (correctionIds: readonly string[]) => void;
  readonly onCommitGesture: (
    target: TimelineGestureTarget,
    preview: TimelineGesturePreview,
  ) => void;
}

export interface TimelineCardListProps {
  readonly deviceId: string;
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly workBlocks?: readonly CapturedWorkBlockV1[];
  readonly reportingTimeZone: string;
  readonly rangeStartIso: string;
  readonly rangeEndIso: string;
  readonly projects?: readonly ProjectV1[];
  readonly categories?: readonly CategoryV1[];
  readonly organizationFilter?: TimelineOrganizationFilter;
  readonly selectedInterval?: SelectedIntervalRef | null;
  readonly onSelectInterval?: ((selection: SelectedIntervalRef) => void) | undefined;
  readonly focusOnArrival?: boolean;
  readonly savedScrollTopRef?: RefObject<SavedScrollTop | null>;
  readonly onScrollTopChange?: ((scrollTop: number) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  /** The Day selection shared with the strip and Sessions. Without it, the list keeps its own. */
  readonly selection?: DaySelection | undefined;
  readonly onSelectionChange?: ((update: (current: DaySelection) => DaySelection) => void) | undefined;
  /** Active fold limit in ms (0 while gaps are shown or when the setting is 0). */
  readonly foldBelowMs?: number;
  /** Saved fold setting in whole seconds, used to label the folded-gaps line even while shown. */
  readonly foldSettingSeconds?: number;
  /** Whether the person has chosen Show gaps for this visit. */
  readonly showFoldedGaps?: boolean;
  readonly onToggleFoldedGaps?: (() => void) | undefined;
}

type GestureController = ReturnType<typeof useTimelineGesture>;

interface SavedScrollTop {
  readonly page: boolean;
  readonly top: number;
}

/** A position saved when leaving Day applies only to the layout it came from: the page scrolls on a phone. */
function savedTopFor(
  savedScrollTopRef: RefObject<SavedScrollTop | null> | undefined,
  container: HTMLElement,
): SavedScrollTop | null {
  const savedTop = savedScrollTopRef?.current ?? null;
  return savedTop !== null && savedTop.page === (getComputedStyle(container).overflowY === "visible") ? savedTop : null;
}

function restoreSavedTop(savedScrollTopRef: RefObject<SavedScrollTop | null> | undefined, container: HTMLElement): boolean {
  const savedTop = savedTopFor(savedScrollTopRef, container);
  if (savedScrollTopRef === undefined || savedTop === null) return false;
  if (savedTop.page) {
    // Unlike the desktop list, this is a one-time snapshot taken when leaving Day.
    savedScrollTopRef.current = null;
    window.scrollTo(0, savedTop.top);
  } else {
    container.scrollTop = savedTop.top;
  }
  return true;
}

function formatContinuationText(continuesBefore: boolean, continuesAfter: boolean): string | null {
  if (continuesBefore && continuesAfter) {
    return "Spans previous and next day";
  }
  if (continuesBefore) {
    return "Continues from previous day";
  }
  if (continuesAfter) {
    return "Continues into next day";
  }
  return null;
}

function formatSourceStatusLabel(status: AnchorSourceStatusV1): string | null {
  switch (status) {
    case "matched":
      return "Source matched";
    case "changed":
      return "Original capture changed";
    case "missing":
      return "Original capture missing";
    case "outside-range":
      return "Original capture on another day";
    default:
      return null;
  }
}

function formatGestureActionLabel(kind: TimelineGestureKind): string {
  if (kind === "resize-start") {
    return "Resizing start";
  }
  if (kind === "resize-end") {
    return "Resizing end";
  }
  return "Moving";
}

const MAX_SOURCE_ANCHORS = 64;

/**
 * Deduplicates and bounds source anchors to at most 64 items (matching the contract cap),
 * retaining the first 63 anchors plus the final anchor when a dense captured span has >64 events.
 */
export function toMinimalSourceAnchors(
  sources: readonly IntervalSourceReferenceV1[],
): SourceAnchorV1[] {
  const seen = new Set<string>();
  const anchors: SourceAnchorV1[] = [];
  for (const source of sources) {
    const key = `${source.bucketId}\0${source.eventId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    anchors.push({
      bucketId: source.bucketId,
      eventId: source.eventId,
      originalStart: source.originalStart,
      originalEnd: source.originalEnd,
    });
  }
  if (anchors.length <= MAX_SOURCE_ANCHORS) {
    return anchors;
  }
  const last = anchors[anchors.length - 1];
  return last !== undefined
    ? [...anchors.slice(0, MAX_SOURCE_ANCHORS - 1), last]
    : anchors.slice(0, MAX_SOURCE_ANCHORS);
}

function handleCardShortcutKeyDown(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  target: TimelineGestureTarget,
  gesture: GestureController,
): void {
  if (
    event.key === "Enter" &&
    gesture.activeGesture?.inputMode === "keyboard" &&
    gesture.activeGesture.target.spanKey === target.spanKey
  ) {
    event.preventDefault();
    gesture.commitKeyboardGesture();
    return;
  }
  if (!event.altKey) {
    return;
  }
  const stepMs = event.shiftKey ? MOVE_NUDGE_MS : EDGE_NUDGE_MS;
  // Match physical key codes first so macOS Option dead-keys (“ ‘ – ≠) and US Shift punctuation ({ } _ +) all work.
  const code = event.code;
  const key = event.key;
  if (code === "ArrowUp" || key === "ArrowUp") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", -stepMs);
  } else if (code === "ArrowDown" || key === "ArrowDown") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", stepMs);
  } else if (code === "BracketLeft" || key === "[" || key === "{") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-start", -stepMs);
  } else if (code === "BracketRight" || key === "]" || key === "}") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-start", stepMs);
  } else if (code === "Minus" || key === "-" || key === "_") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-end", -stepMs);
  } else if (code === "Equal" || key === "=" || key === "+") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-end", stepMs);
  }
}

function DestinationSlotMarker({
  position,
  activeGesture,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
}: {
  readonly position: "top" | "bottom";
  readonly activeGesture: ActiveTimelineGesture;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
}) {
  const { preview, target } = activeGesture;
  const nextStart = formatLocalDateTimePreview(
    preview.nextStart,
    reportingTimeZone,
    baseLocalDate,
  );
  const nextEnd = formatLocalDateTimePreview(preview.nextEnd, reportingTimeZone, baseLocalDate, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const hasConflict = preview.conflicts.length > 0;

  return (
    <div
      className={styles.destinationMarker}
      data-position={position}
      data-has-conflict={hasConflict}
      data-testid="timeline-destination-marker"
      aria-hidden="true"
    >
      <span className={styles.destinationLine} />
      <span className={styles.destinationTag}>
        {target.label} · {nextStart} – {nextEnd} ({formatExactDurationMs(preview.durationMs)})
      </span>
    </div>
  );
}

function useSpanTimes({ start, end, durationMs }: EditedTimelineSpanV1, zone: string, rangeEndIso: string) {
  return useMemo(() => ({
    startTime: formatExactLocalTimeInTimeZone(start, zone, { milliseconds:durationMs < 1000 }),
    endTime: formatExactLocalTimeInTimeZone(end, zone, { milliseconds:durationMs < 1000, isRangeEnd: true, rangeEndIso }),
  }), [start, end, durationMs, zone, rangeEndIso]);
}

function TimelineRowFrame({
  spanIndex,
  startTime,
  destinationMarker,
  activeGesture,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  batchSelect,
  children,
}: {
  readonly spanIndex: number;
  readonly startTime: string;
  readonly destinationMarker: "top" | "bottom" | null;
  readonly activeGesture: ActiveTimelineGesture | null;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly batchSelect?: {
    readonly checked: boolean;
    readonly label: string;
    readonly disabled: boolean;
    readonly onToggle: (shiftKey: boolean) => void;
  };
  readonly children: ReactNode;
}) {
  const shiftModifierRef = useRef(false);

  return (
    <li
      className={styles.timelineRow}
      data-span-index={spanIndex}
      data-selectable={batchSelect !== undefined}
      data-batch-selected={batchSelect?.checked === true}
      tabIndex={-1}
    >
      {destinationMarker !== null && activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime.split(".")[0]}
      </span>
      {children}
      {batchSelect !== undefined && (
        <span className={styles.rowSelectCell}>
          <input
            type="checkbox"
            className={styles.rowSelectCheckbox}
            checked={batchSelect.checked}
            disabled={batchSelect.disabled}
            aria-label={batchSelect.label}
            title="Select interval for batch assignment (Shift-click for range)"
            onMouseDown={(event) => {
              shiftModifierRef.current = event.shiftKey;
            }}
            onClickCapture={(event) => {
              if (event.shiftKey) {
                shiftModifierRef.current = true;
              }
            }}
            onKeyDownCapture={(event) => {
              if (event.key === " ") {
                shiftModifierRef.current = event.shiftKey;
              }
            }}
            onChange={(event) => {
              const nativeShift =
                "shiftKey" in event.nativeEvent &&
                Boolean((event.nativeEvent as MouseEvent).shiftKey);
              const shiftKey = nativeShift || shiftModifierRef.current;
              shiftModifierRef.current = false;
              batchSelect.onToggle(shiftKey);
            }}
          />
        </span>
      )}
    </li>
  );
}

function DraggableCardTrigger({
  spanKey,
  detailsId,
  isExpanded,
  gestureTarget,
  gesture,
  onToggle,
  children,
}: {
  readonly spanKey: string;
  readonly detailsId: string;
  readonly isExpanded: boolean;
  readonly gestureTarget: TimelineGestureTarget | null;
  readonly gesture: GestureController;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={styles.cardTrigger}
      data-draggable={gestureTarget !== null}
      aria-expanded={isExpanded}
      aria-controls={detailsId}
      aria-keyshortcuts={
        gestureTarget !== null
          ? "Alt+ArrowUp Alt+ArrowDown Alt+[ Alt+] Alt+- Alt+="
          : undefined
      }
      onPointerDown={
        gestureTarget !== null
          ? (event) => gesture.startPointerGesture(event, gestureTarget, "move")
          : undefined
      }
      onPointerMove={gestureTarget !== null ? gesture.handlePointerMove : undefined}
      onPointerUp={gestureTarget !== null ? gesture.handlePointerUp : undefined}
      onPointerCancel={gestureTarget !== null ? gesture.handlePointerCancel : undefined}
      onLostPointerCapture={
        gestureTarget !== null ? gesture.handleLostPointerCapture : undefined
      }
      onKeyDown={
        gestureTarget !== null
          ? (event) => handleCardShortcutKeyDown(event, gestureTarget, gesture)
          : undefined
      }
      onClick={() => {
        if (!gesture.consumeSuppressedClick(spanKey)) {
          onToggle();
        }
      }}
    >
      {children}
    </button>
  );
}

function GestureGhostPreview({
  activeGesture,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  onApply,
  onCancel,
}: {
  readonly activeGesture: ActiveTimelineGesture;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}) {
  const { inputMode, target, preview } = activeGesture;
  const origStart = formatLocalDateTimePreview(
    preview.originalStart,
    reportingTimeZone,
    baseLocalDate,
  );
  const origEnd = formatLocalDateTimePreview(
    preview.originalEnd,
    reportingTimeZone,
    baseLocalDate,
    {
      isRangeEnd: true,
      rangeEndIso,
    },
  );
  const nextStart = formatLocalDateTimePreview(
    preview.nextStart,
    reportingTimeZone,
    baseLocalDate,
  );
  const nextEnd = formatLocalDateTimePreview(preview.nextEnd, reportingTimeZone, baseLocalDate, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const hasConflict = preview.conflicts.length > 0;
  const snapLabel = preview.snapMs === FINE_GESTURE_SNAP_MS ? "1m snap" : "5m snap";

  return (
    <div
      className={styles.gestureGhostDock}
      data-input-mode={inputMode}
      data-dock-edge={activeGesture.dockEdge}
    >
      <div
        className={styles.gestureGhost}
        role="status"
        aria-live={inputMode === "keyboard" ? "polite" : "off"}
        data-testid="timeline-gesture-ghost"
        data-gesture-kind={preview.kind}
        data-has-conflict={hasConflict}
      >
        <div className={styles.gestureGhostHeader}>
          <span className={styles.manualPill}>{formatGestureActionLabel(preview.kind)}</span>
          <strong className={styles.cardTitle}>{target.label}</strong>
          <span className={styles.cardPill}>{snapLabel}</span>
          <span className={styles.durationBadge} data-testid="gesture-ghost-duration">
            {formatExactDurationMs(preview.durationMs)}
          </span>
        </div>

        <p className={styles.gestureGhostTimes} data-testid="gesture-ghost-times">
          <span>
            {origStart} – {origEnd}
          </span>
          <span aria-hidden="true"> → </span>
          <strong>
            {nextStart} – {nextEnd}
          </strong>
          {preview.crossesMidnightBefore && (
            <span className={styles.cardContinuation}> · Crosses midnight (previous day)</span>
          )}
          {preview.crossesMidnightAfter && (
            <span className={styles.cardContinuation}> · Crosses midnight (next day)</span>
          )}
        </p>

        {hasConflict && (
          <div className={styles.gestureGhostConflicts} data-testid="gesture-ghost-conflicts">
            <p className={styles.inlineError}>
              Overlaps{" "}
              {preview.conflicts.length === 1
                ? "1 saved entry"
                : `${String(preview.conflicts.length)} saved entries`}
              :
            </p>
            <ul className={styles.conflictList}>
              {preview.conflicts.map((conflict) => (
                <li key={conflict.entryId}>
                  <strong>{conflict.label}</strong> (
                  {formatLocalDateTimePreview(conflict.start, reportingTimeZone, baseLocalDate)} –{" "}
                  {formatLocalDateTimePreview(conflict.end, reportingTimeZone, baseLocalDate)})
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={styles.gestureGhostFooter}>
          {inputMode === "pointer" ? (
            <span className={styles.cardMetaText}>
              {hasConflict
                ? "Release to resolve conflict · Press Escape to cancel"
                : "Release to save · Hold Shift for 1m snap · Press Escape to cancel"}
            </span>
          ) : (
            <div className={styles.editorActions}>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={!preview.changed}
                onClick={onApply}
              >
                {hasConflict ? "Resolve conflict" : "Apply timing"}
              </button>
              <button type="button" className={styles.secondaryButton} onClick={onCancel}>
                Cancel (Esc)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const KEYBOARD_NUDGE_ACTIONS: readonly {
  readonly kind: TimelineGestureKind;
  readonly deltaMs: number;
  readonly buttonText: string;
  readonly buildAriaLabel: (label: string) => string;
}[] = [
  {
    kind: "move",
    deltaMs: -MOVE_NUDGE_MS,
    buttonText: "Move −15m",
    buildAriaLabel: (label) => `Move ${label} 15 minutes earlier`,
  },
  {
    kind: "move",
    deltaMs: MOVE_NUDGE_MS,
    buttonText: "Move +15m",
    buildAriaLabel: (label) => `Move ${label} 15 minutes later`,
  },
  {
    kind: "resize-start",
    deltaMs: -EDGE_NUDGE_MS,
    buttonText: "Start −5m",
    buildAriaLabel: (label) => `Resize start of ${label} 5 minutes earlier`,
  },
  {
    kind: "resize-start",
    deltaMs: EDGE_NUDGE_MS,
    buttonText: "Start +5m",
    buildAriaLabel: (label) => `Resize start of ${label} 5 minutes later`,
  },
  {
    kind: "resize-end",
    deltaMs: -EDGE_NUDGE_MS,
    buttonText: "End −5m",
    buildAriaLabel: (label) => `Resize end of ${label} 5 minutes earlier`,
  },
  {
    kind: "resize-end",
    deltaMs: EDGE_NUDGE_MS,
    buttonText: "End +5m",
    buildAriaLabel: (label) => `Resize end of ${label} 5 minutes later`,
  },
];

function KeyboardNudgeBar({
  label,
  target,
  disabled,
  gesture,
}: {
  readonly label: string;
  readonly target: TimelineGestureTarget;
  readonly disabled: boolean;
  readonly gesture: GestureController;
}) {
  return (
    <div
      className={styles.nudgeRow}
      role="group"
      aria-label={`Keyboard move and resize controls for ${label}`}
    >
      <span className={styles.nudgeLabel}>Quick adjust</span>
      {KEYBOARD_NUDGE_ACTIONS.map((action) => (
        <button
          key={action.buttonText}
          type="button"
          className={styles.nudgeButton}
          aria-label={action.buildAriaLabel(label)}
          disabled={disabled}
          onClick={() => gesture.nudgeByKeyboard(target, action.kind, action.deltaMs)}
        >
          {action.buttonText}
        </button>
      ))}
    </div>
  );
}

function ResizeEdgeHandles({
  target,
  gesture,
}: {
  readonly target: TimelineGestureTarget;
  readonly gesture: GestureController;
}) {
  const handles: readonly {
    readonly kind: "resize-start" | "resize-end";
    readonly className: string | undefined;
    readonly title: string;
  }[] = [
    {
      kind: "resize-start",
      className: styles.resizeHandleTop,
      title: "Drag top edge to resize start (Hold Shift for 1m snap)",
    },
    {
      kind: "resize-end",
      className: styles.resizeHandleBottom,
      title: "Drag bottom edge to resize end (Hold Shift for 1m snap)",
    },
  ];

  return (
    <>
      {handles.map((handle) => (
        <span
          key={handle.kind}
          aria-hidden="true"
          className={handle.className}
          title={handle.title}
          data-gesture-handle={handle.kind}
          onPointerDown={(event) => gesture.startPointerGesture(event, target, handle.kind)}
          onPointerMove={gesture.handlePointerMove}
          onPointerUp={gesture.handlePointerUp}
          onPointerCancel={gesture.handlePointerCancel}
          onLostPointerCapture={gesture.handleLostPointerCapture}
        />
      ))}
    </>
  );
}

function SourceEvidenceList({
  sources,
  reportingTimeZone,
  rangeEndIso,
  showAppName,
}: {
  readonly sources: readonly IntervalSourceReferenceV1[];
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly showAppName: boolean;
}) {
  return (
    <ol className={styles.sourceList} aria-label="Captured window details">
      {sources.map((source) => {
        const milliseconds = source.durationMs < 1000;
        const startTime = formatExactLocalTimeInTimeZone(source.start, reportingTimeZone, { milliseconds });
        const endTime = formatExactLocalTimeInTimeZone(source.end, reportingTimeZone, {
          milliseconds,
          isRangeEnd: true,
          rangeEndIso,
        });
        const originalStartTime = formatExactLocalTimeInTimeZone(source.originalStart, reportingTimeZone);
        const originalEndTime = formatExactLocalTimeInTimeZone(source.originalEnd, reportingTimeZone);
        const isClipped = source.continuesBefore || source.continuesAfter;
        const displayTitle = source.title.length > 0 ? source.title : "(Untitled window)";

        return (
          <li key={`${source.eventId}:${source.start}`} className={styles.sourceItem}>
            <div className={styles.sourceHeader}>
              <span className={styles.sourceTime}>
                {startTime} – {endTime}
              </span>
              {showAppName && <span className={styles.sourceApp}>{source.app}</span>}
              <span className={styles.sourceDuration}>{formatDurationMs(source.durationMs)}</span>
            </div>
            <p className={styles.sourceTitle}>{displayTitle}</p>
            {source.url !== undefined && (
              <p className={styles.sourceUrl} data-testid="source-sanitized-url">
                {source.url}
              </p>
            )}
            {isClipped && (
              <p className={styles.sourceMeta}>
                Original event: {originalStartTime} – {originalEndTime} ({reportingTimeZone})
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const ManualEntrySpanRow = memo(function ManualEntrySpanRow({
  span,
  spanIndex,
  spanKey,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  projects,
  categories,
  projectById,
  categoryById,
  isFiltered,
  isFilterMatch,
  isExpanded,
  isSelected,
  isBatchSelected,
  onToggle,
  onBatchSelectToggle,
  editHandlers,
  gesture,
  isConflictTarget,
  destinationMarker,
}: {
  readonly span: ManualEntrySpanV1;
  readonly spanIndex: number;
  readonly spanKey: string;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly projectById: ReadonlyMap<string, ProjectV1>;
  readonly categoryById: ReadonlyMap<string, CategoryV1>;
  readonly isFiltered: boolean;
  readonly isFilterMatch: boolean;
  readonly isExpanded: boolean;
  readonly isSelected: boolean;
  readonly isBatchSelected: boolean;
  readonly onToggle: () => void;
  readonly onBatchSelectToggle?: ((shiftKey: boolean) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly isConflictTarget: boolean;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const { startTime, endTime } = useSpanTimes(span, reportingTimeZone, rangeEndIso);
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);
  const sourceStatusLabel = formatSourceStatusLabel(span.sourceStatus);

  const savedEntry = editHandlers?.savedEntries.find((entry) => entry.id === span.entryId);
  const canSplit = savedEntry !== undefined && canSplitSavedEntry(savedEntry);
  const canMerge =
    savedEntry !== undefined &&
    editHandlers !== undefined &&
    canMergeSavedEntry(savedEntry, editHandlers.savedEntries);

  const org = getSpanOrganization(span);
  const assignedProject = org.projectId !== null ? projectById.get(org.projectId) : undefined;
  const assignedCategory = org.categoryId !== null ? categoryById.get(org.categoryId) : undefined;
  const colorStyle = getOrganizationColorStyle(assignedCategory?.color ?? null);

  const gestureTarget: TimelineGestureTarget | null =
    editHandlers !== undefined && savedEntry !== undefined
      ? {
          targetKind: "saved-entry",
          spanKey,
          entry: savedEntry,
          label: savedEntry.label,
          originalStart: savedEntry.start,
          originalEnd: savedEntry.end,
          isExpanded,
        }
      : null;

  const isDraggingThis = gesture.activeGesture?.target.spanKey === spanKey;

  return (
    <TimelineRowFrame
      spanIndex={spanIndex}
      startTime={startTime}
      destinationMarker={destinationMarker}
      activeGesture={gesture.activeGesture}
      reportingTimeZone={reportingTimeZone}
      baseLocalDate={baseLocalDate}
      rangeEndIso={rangeEndIso}
      {...(editHandlers !== undefined && onBatchSelectToggle !== undefined
        ? {
            batchSelect: {
              checked: isBatchSelected,
              disabled: editHandlers.isMutating,
              label: `Select ${span.label} ${startTime} – ${endTime}`,
              onToggle: onBatchSelectToggle,
            },
          }
        : {})}
    >
      <div
        className={styles.cardShell}
        style={colorStyle}
        data-kind="manual-entry"
        data-muted={isFiltered && !isFilterMatch}
        data-expanded={isExpanded}
        data-selected={isSelected}
        data-draggable={gestureTarget !== null}
        data-dragging={isDraggingThis}
        data-conflict-target={isConflictTarget}
      >
        <DraggableCardTrigger
          spanKey={spanKey}
          detailsId={detailsId}
          isExpanded={isExpanded}
          gestureTarget={gestureTarget}
          gesture={gesture}
          onToggle={onToggle}
        >
          <span className={styles.cardIcon} data-tone="manual">
            <DayReviewIcon name="manual" />
          </span>
          <span className={styles.cardMain}>
            <span className={styles.cardHeadingRow}>
              <strong className={styles.cardTitle}>
                {isFiltered && isFilterMatch && <span aria-hidden="true">✓ </span>}
                {span.label}
              </strong>
              <span className={styles.manualPill}>
                {span.entryKind === "correction" ? "Correction" : "Manual"}
              </span>
              <OrganizationTagBadges project={assignedProject} category={assignedCategory} />
              {span.note.trim().length > 0 && (
                <span className={styles.cardMetaText}>Has note</span>
              )}
            </span>
            {continuation !== null && <span className={styles.cardContinuation}>{continuation}</span>}
          </span>
          <span className={styles.cardTimeRange}>
            {startTime} – {endTime}
          </span>
          <span className={styles.cardDuration}>{durationLabel}</span>
          <span className={styles.cardChevron}>
            <DayReviewIcon name={isExpanded ? "up" : "down"} />
          </span>
        </DraggableCardTrigger>
        {!isExpanded && editHandlers && savedEntry && (
          <button type="button" className={styles.quickEdit} aria-label={`Edit saved entry at ${startTime}`}
            data-edit-entry={savedEntry.id} data-edit-start={span.start}
            aria-description={span.label}
            disabled={editHandlers.isMutating} title="Edit entry"
            onClick={(event) => editHandlers.onEditEntry(event.currentTarget, savedEntry, { hideNoteUntilRevealed: true })}>
            <DayReviewIcon name="manual" /><span>Edit</span>
          </button>
        )}

        {isExpanded && (
          <div id={detailsId} className={styles.cardDetails}>
            {editHandlers !== undefined && savedEntry !== undefined && (
              <OrganizationAssignmentControls
                itemLabel={span.label}
                projectId={org.projectId}
                categoryId={org.categoryId}
                projectSource={org.projectSource}
                categorySource={org.categorySource}
                isCapturedSpan={false}
                projects={projects}
                categories={categories}
                disabled={editHandlers.isMutating}
                onChangeProject={(nextProjectId) =>
                  editHandlers.onUpdateEntryOrganization(savedEntry.id, {
                    projectId: nextProjectId,
                  })
                }
                onChangeCategory={(nextCategoryId) =>
                  editHandlers.onUpdateEntryOrganization(savedEntry.id, {
                    categoryId: nextCategoryId,
                  })
                }
              />
            )}
            <div className={styles.entryNoteBlock}>
              <strong className={styles.entryDetailHeading}>Notes</strong>
              <p className={styles.entryNoteText}>
                {span.note.trim().length > 0 ? span.note : "No notes added."}
              </p>
            </div>
            {sourceStatusLabel !== null && (
              <p className={styles.sourceMeta}>Captured anchor status: {sourceStatusLabel}</p>
            )}
            {gestureTarget !== null && editHandlers !== undefined && (
              <KeyboardNudgeBar
                label={span.label}
                target={gestureTarget}
                disabled={editHandlers.isMutating}
                gesture={gesture}
              />
            )}
            {editHandlers !== undefined && savedEntry !== undefined && (
              <div
                className={styles.cardActionRow}
                role="group"
                aria-label={`Actions for ${span.label}`}
              >
                <button
                  type="button"
                  className={styles.cardActionButton}
                  aria-label={`Edit ${span.label}`}
                  data-edit-entry={savedEntry.id} data-edit-start={span.start}
                  disabled={editHandlers.isMutating}
                  onClick={(event) => editHandlers.onEditEntry(event.currentTarget, savedEntry)}
                >
                  <DayReviewIcon name="manual" />
                  Edit
                </button>
                {canSplit && (
                  <button
                    type="button"
                    className={styles.cardActionButton}
                    aria-label={`Split ${span.label}`}
                    disabled={editHandlers.isMutating}
                    onClick={(event) => editHandlers.onSplitEntry(event.currentTarget, savedEntry)}
                  >
                    <DayReviewIcon name="split" />
                    Split
                  </button>
                )}
                {canMerge && (
                  <button
                    type="button"
                    className={styles.cardActionButton}
                    aria-label={`Merge ${span.label}`}
                    disabled={editHandlers.isMutating}
                    onClick={(event) => editHandlers.onMergeEntry(event.currentTarget, savedEntry)}
                  >
                    <DayReviewIcon name="merge" />
                    Merge
                  </button>
                )}
                {span.hiddenSpanId !== null && (
                  <button
                    type="button"
                    className={styles.cardActionButton}
                    aria-label={`Restore original for ${span.label}`}
                    disabled={editHandlers.isMutating}
                    onClick={() => editHandlers.onRestoreSpan({ entryId: savedEntry.id })}
                  >
                    <DayReviewIcon name="restore" />
                    Restore original
                  </button>
                )}
                <button
                  type="button"
                  className={styles.cardDangerButton}
                  aria-label={`Delete ${span.label}`}
                  disabled={editHandlers.isMutating}
                  onClick={() => editHandlers.onDeleteEntry(savedEntry.id)}
                >
                  <DayReviewIcon name="trash" />
                  Delete
                </button>
              </div>
            )}
          </div>
        )}

        {gestureTarget !== null && <ResizeEdgeHandles target={gestureTarget} gesture={gesture} />}
      </div>
    </TimelineRowFrame>
  );
});

const HiddenSpanRow = memo(function HiddenSpanRow({
  span,
  spanIndex,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isSelected,
  isBatchSelected,
  onBatchSelectToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: HiddenSpanV1;
  readonly spanIndex: number;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isSelected: boolean;
  readonly isBatchSelected: boolean;
  readonly onBatchSelectToggle?: ((shiftKey: boolean) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const { startTime, endTime } = useSpanTimes(span, reportingTimeZone, rangeEndIso);
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);
  const sourceStatusLabel = formatSourceStatusLabel(span.sourceStatus);

  let reasonLabel = "Hidden";
  let reasonMeta = "Removed from Edited totals";
  if (span.reason === "moved") {
    reasonLabel = "Moved";
    reasonMeta = "Moved to another time";
  } else if (span.reason === "resized") {
    reasonLabel = "Resized";
    reasonMeta = "Adjusted captured span";
  }

  return (
    <TimelineRowFrame
      spanIndex={spanIndex}
      startTime={startTime}
      destinationMarker={destinationMarker}
      activeGesture={gesture.activeGesture}
      reportingTimeZone={reportingTimeZone}
      baseLocalDate={baseLocalDate}
      rangeEndIso={rangeEndIso}
      {...(editHandlers !== undefined && onBatchSelectToggle !== undefined
        ? {
            batchSelect: {
              checked: isBatchSelected,
              disabled: editHandlers.isMutating,
              label: `Select ${reasonLabel} ${startTime} – ${endTime}`,
              onToggle: onBatchSelectToggle,
            },
          }
        : {})}
    >
      <div
        className={styles.gapCard}
        data-kind="hidden"
        data-selected={isSelected}
        role="group"
        aria-label={`${reasonLabel} gap, ${startTime} to ${endTime}, ${durationLabel}`}
      >
        <span className={styles.cardIcon} data-tone="hidden">
          <DayReviewIcon name="hidden" />
        </span>
        <span className={styles.cardMain}>
          <span className={styles.cardHeadingRow}>
            <strong className={styles.gapTitle}>{reasonLabel}</strong>
            <span className={styles.cardMetaText}>{reasonMeta}</span>
            {sourceStatusLabel !== null && (
              <span className={styles.cardMetaText}>· {sourceStatusLabel}</span>
            )}
          </span>
          {continuation !== null && <span className={styles.cardContinuation}>{continuation}</span>}
        </span>
        <span className={styles.cardTimeRange}>
          {startTime} – {endTime}
        </span>
        <span className={styles.cardDuration}>{durationLabel}</span>
        {editHandlers !== undefined && (
          <div className={styles.gapActions}>
            <button
              type="button"
              className={styles.gapActionButton}
              aria-label={`Restore ${reasonLabel.toLowerCase()} interval ${startTime} to ${endTime}`}
              disabled={editHandlers.isMutating}
              onClick={() => editHandlers.onRestoreSpan({ hiddenSpanId: span.hiddenSpanId })}
            >
              Restore
            </button>
            <button
              type="button"
              className={styles.gapActionButton}
              aria-label={`Add entry for ${startTime} to ${endTime}`}
              disabled={editHandlers.isMutating}
              data-edit-start={span.start}
              onClick={(event) =>
                editHandlers.onCreateFromSpan(event.currentTarget, {
                  originLabel: `From hidden gap ${startTime} – ${endTime}`,
                  suggestedLabel: "",
                  startIso: span.start,
                  endIso: span.end,
                })
              }
            >
              Add entry
            </button>
          </div>
        )}
      </div>
    </TimelineRowFrame>
  );
});

const ActiveSpanRow = memo(function ActiveSpanRow({
  span,
  spanIndex,
  spanKey,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  projects,
  categories,
  projectById,
  categoryById,
  isFiltered,
  isFilterMatch,
  isExpanded,
  isSelected,
  isBatchSelected,
  onToggle,
  onBatchSelectToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: ActiveTimelineSpanV1;
  readonly spanIndex: number;
  readonly spanKey: string;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly projectById: ReadonlyMap<string, ProjectV1>;
  readonly categoryById: ReadonlyMap<string, CategoryV1>;
  readonly isFiltered: boolean;
  readonly isFilterMatch: boolean;
  readonly isExpanded: boolean;
  readonly isSelected: boolean;
  readonly isBatchSelected: boolean;
  readonly onToggle: () => void;
  readonly onBatchSelectToggle?: ((shiftKey: boolean) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const { startTime, endTime } = useSpanTimes(span, reportingTimeZone, rangeEndIso);
  const durationLabel = formatDurationMs(span.durationMs);
  const sourceCountLabel =
    span.sources.length === 1 ? "1 window" : `${String(span.sources.length)} windows`;
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);

  const org = getSpanOrganization(span);
  const assignedProject = org.projectId !== null ? projectById.get(org.projectId) : undefined;
  const assignedCategory = org.categoryId !== null ? categoryById.get(org.categoryId) : undefined;
  const hasManualOverride = org.projectSource === "manual" || org.categorySource === "manual";
  const colorStyle = getOrganizationColorStyle(assignedCategory?.color ?? null);
  const minimalAnchors = toMinimalSourceAnchors(span.sources);
  const primaryLabel = span.site ?? span.app;
  const identity = toolIdentity(primaryLabel, span.site !== undefined);

  function correctInterval(event: React.MouseEvent<HTMLButtonElement>) {
    editHandlers?.onCorrectCaptured(event.currentTarget, {
      originLabel: `Captured ${primaryLabel} (${startTime} – ${endTime})`,
      suggestedLabel: primaryLabel,
      anchorStart: span.start,
      anchorEnd: span.end,
      projectId: org.projectId,
      categoryId: org.categoryId,
      sourceAnchors: minimalAnchors,
    });
  }

  const gestureTarget: TimelineGestureTarget | null =
    editHandlers !== undefined
      ? {
          targetKind: "captured-active",
          spanKey,
          app: span.app,
          label: primaryLabel,
          originalStart: span.start,
          originalEnd: span.end,
          projectId: org.projectId,
          categoryId: org.categoryId,
          sourceAnchors: minimalAnchors,
        }
      : null;

  const isDraggingThis = gesture.activeGesture?.target.spanKey === spanKey;

  return (
    <TimelineRowFrame
      spanIndex={spanIndex}
      startTime={startTime}
      destinationMarker={destinationMarker}
      activeGesture={gesture.activeGesture}
      reportingTimeZone={reportingTimeZone}
      baseLocalDate={baseLocalDate}
      rangeEndIso={rangeEndIso}
      {...(editHandlers !== undefined && onBatchSelectToggle !== undefined
        ? {
            batchSelect: {
              checked: isBatchSelected,
              disabled: editHandlers.isMutating,
              label: `Select ${primaryLabel} ${startTime} – ${endTime}`,
              onToggle: onBatchSelectToggle,
            },
          }
        : {})}
    >
      <div
        className={styles.cardShell}
        style={{ ...colorStyle, "--tool-tone": identity.tone } as React.CSSProperties}
        data-kind="active"
        data-muted={isFiltered && !isFilterMatch}
        data-expanded={isExpanded}
        data-selected={isSelected}
        data-draggable={gestureTarget !== null}
        data-dragging={isDraggingThis}
      >
        <DraggableCardTrigger
          spanKey={spanKey}
          detailsId={detailsId}
          isExpanded={isExpanded}
          gestureTarget={gestureTarget}
          gesture={gesture}
          onToggle={onToggle}
        >
          <span className={styles.cardIcon} data-tone="active">
            <ToolIcon label={primaryLabel} kind={span.site !== undefined ? "site" : "app"} size="tile" />
          </span>
          <span className={styles.cardMain}>
            <span className={styles.cardHeadingRow}>
              <strong className={styles.cardTitle}>
                {isFiltered && isFilterMatch && <span aria-hidden="true">✓ </span>}
                {primaryLabel}
              </strong>
              <span className={styles.srOnly}>Active</span>
              {span.site !== undefined && (
                <span className={styles.cardMetaText}>via {span.app}</span>
              )}
              <OrganizationTagBadges
                project={assignedProject}
                category={assignedCategory}
                showOverrideBadge={hasManualOverride}
              />
              <span className={styles.cardMetaText}>{sourceCountLabel}</span>
            </span>
            {continuation !== null && <span className={styles.cardContinuation}>{continuation}</span>}
          </span>
          <span className={styles.cardTimeRange}>
            {startTime} – {endTime}
          </span>
          <span className={styles.cardDuration}>{durationLabel}</span>
          <span className={styles.cardChevron}>
            <DayReviewIcon name={isExpanded ? "up" : "down"} />
          </span>
        </DraggableCardTrigger>
        {!isExpanded && editHandlers && (
          <button type="button" className={styles.quickEdit} aria-label={`Edit captured interval at ${startTime}`}
            data-edit-start={span.start}
            disabled={editHandlers.isMutating} title="Edit captured interval" onClick={correctInterval}>
            <DayReviewIcon name="manual" /><span>Edit</span>
          </button>
        )}

        {isExpanded && (
          <div id={detailsId} className={styles.cardDetails}>
            {editHandlers !== undefined && (
              <OrganizationAssignmentControls
                itemLabel={`${primaryLabel} ${startTime} – ${endTime}`}
                projectId={org.projectId}
                categoryId={org.categoryId}
                projectSource={org.projectSource}
                categorySource={org.categorySource}
                isCapturedSpan={true}
                projects={projects}
                categories={categories}
                disabled={editHandlers.isMutating}
                onChangeProject={(nextProjectId) =>
                  editHandlers.onSetSpanFieldOverride({
                    startIso: span.start,
                    endIso: span.end,
                    project: { mode: "manual", value: nextProjectId },
                    sourceAnchors: minimalAnchors,
                  })
                }
                onChangeCategory={(nextCategoryId) =>
                  editHandlers.onSetSpanFieldOverride({
                    startIso: span.start,
                    endIso: span.end,
                    category: { mode: "manual", value: nextCategoryId },
                    sourceAnchors: minimalAnchors,
                  })
                }
                onResetToAutomatic={() =>
                  editHandlers.onSetSpanFieldOverride({
                    startIso: span.start,
                    endIso: span.end,
                    project: { mode: "automatic" },
                    category: { mode: "automatic" },
                    sourceAnchors: minimalAnchors,
                  })
                }
              />
            )}
            <AssignmentExplanationDetails explanation={span.assignmentExplanation} />
            <WatcherDetails start={span.start} end={span.end} zone={reportingTimeZone} />
            <SourceEvidenceList
              sources={span.sources}
              reportingTimeZone={reportingTimeZone}
              rangeEndIso={rangeEndIso}
              showAppName={false}
            />
            {gestureTarget !== null && editHandlers !== undefined && (
              <KeyboardNudgeBar
                label={primaryLabel}
                target={gestureTarget}
                disabled={editHandlers.isMutating}
                gesture={gesture}
              />
            )}
            {editHandlers !== undefined && (
              <div
                className={styles.cardActionRow}
                role="group"
                aria-label={`Edit actions for ${primaryLabel} ${startTime} to ${endTime}`}
              >
                <button
                  type="button"
                  className={styles.cardActionButton}
                  disabled={editHandlers.isMutating}
                  data-edit-start={span.start}
                  onClick={(event) =>
                    editHandlers.onCreateFromSpan(event.currentTarget, {
                      originLabel: `From captured ${primaryLabel} (${startTime} – ${endTime})`,
                      suggestedLabel: primaryLabel,
                      startIso: span.start,
                      endIso: span.end,
                    })
                  }
                >
                  <DayReviewIcon name="plus" />
                  Create entry from interval
                </button>
                <button
                  type="button"
                  className={styles.cardActionButton}
                  disabled={editHandlers.isMutating}
                  data-edit-start={span.start}
                  onClick={correctInterval}
                >
                  <DayReviewIcon name="manual" />
                  Move / adjust
                </button>
                <button
                  type="button"
                  className={styles.cardDangerButton}
                  disabled={editHandlers.isMutating}
                  onClick={() =>
                    editHandlers.onHideCaptured({
                      startIso: span.start,
                      endIso: span.end,
                      sourceAnchors: toMinimalSourceAnchors(span.sources),
                    })
                  }
                >
                  <DayReviewIcon name="hidden" />
                  Hide interval
                </button>
              </div>
            )}
          </div>
        )}

        {gestureTarget !== null && <ResizeEdgeHandles target={gestureTarget} gesture={gesture} />}
      </div>
    </TimelineRowFrame>
  );
});

const IdleSpanRow = memo(function IdleSpanRow({
  span,
  spanIndex,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isSelected,
  isBatchSelected,
  onBatchSelectToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: IdleTimelineSpanV1;
  readonly spanIndex: number;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isSelected: boolean;
  readonly isBatchSelected: boolean;
  readonly onBatchSelectToggle?: ((shiftKey: boolean) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const { startTime, endTime } = useSpanTimes(span, reportingTimeZone, rangeEndIso);
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);

  return (
    <TimelineRowFrame
      spanIndex={spanIndex}
      startTime={startTime}
      destinationMarker={destinationMarker}
      activeGesture={gesture.activeGesture}
      reportingTimeZone={reportingTimeZone}
      baseLocalDate={baseLocalDate}
      rangeEndIso={rangeEndIso}
      {...(editHandlers !== undefined && onBatchSelectToggle !== undefined
        ? {
            batchSelect: {
              checked: isBatchSelected,
              disabled: editHandlers.isMutating,
              label: `Select Idle ${startTime} – ${endTime}`,
              onToggle: onBatchSelectToggle,
            },
          }
        : {})}
    >
      <div
        className={styles.gapCard}
        data-kind="idle"
        data-selected={isSelected}
        role="group"
        aria-label={`Idle, ${startTime} to ${endTime}, ${durationLabel}`}
      >
        <span className={styles.cardIcon} data-tone="idle">
          <DayReviewIcon name="idle" />
        </span>
        <span className={styles.cardMain}>
          <span className={styles.cardHeadingRow}>
            <strong className={styles.gapTitle}>Idle</strong>
            <span className={styles.cardMetaText}>Confirmed away</span>
          </span>
          {continuation !== null && <span className={styles.cardContinuation}>{continuation}</span>}
        </span>
        <span className={styles.cardTimeRange}>
          {startTime} – {endTime}
        </span>
        <span className={styles.cardDuration}>{durationLabel}</span>
        {editHandlers !== undefined && (
          <div className={styles.gapActions}>
            <button
              type="button"
              className={styles.gapActionButton}
              aria-label={`Add entry for idle gap ${startTime} to ${endTime}`}
              disabled={editHandlers.isMutating}
              data-edit-start={span.start}
              onClick={(event) =>
                editHandlers.onCreateFromSpan(event.currentTarget, {
                  originLabel: `From idle gap ${startTime} – ${endTime}`,
                  suggestedLabel: "",
                  startIso: span.start,
                  endIso: span.end,
                })
              }
            >
              Add entry
            </button>
          </div>
        )}
      </div>
    </TimelineRowFrame>
  );
});

const UnknownSpanRow = memo(function UnknownSpanRow({
  span,
  spanIndex,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isExpanded,
  isSelected,
  isBatchSelected,
  onToggle,
  onBatchSelectToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: UnknownTimelineSpanV1;
  readonly spanIndex: number;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly isSelected: boolean;
  readonly isBatchSelected: boolean;
  readonly onToggle: () => void;
  readonly onBatchSelectToggle?: ((shiftKey: boolean) => void) | undefined;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const { startTime, endTime } = useSpanTimes(span, reportingTimeZone, rangeEndIso);
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);
  const unknownBatchSelect =
    editHandlers !== undefined && onBatchSelectToggle !== undefined
      ? {
          checked: isBatchSelected,
          disabled: editHandlers.isMutating,
          label: `Select Unknown ${startTime} – ${endTime}`,
          onToggle: onBatchSelectToggle,
        }
      : undefined;

  if (span.reason === "missing-window-data" || span.sources.length === 0) {
    return (
      <TimelineRowFrame
        spanIndex={spanIndex}
        startTime={startTime}
        destinationMarker={destinationMarker}
        activeGesture={gesture.activeGesture}
        reportingTimeZone={reportingTimeZone}
        baseLocalDate={baseLocalDate}
        rangeEndIso={rangeEndIso}
        {...(unknownBatchSelect !== undefined ? { batchSelect: unknownBatchSelect } : {})}
      >
        <div
          className={styles.gapCard}
          data-kind="unknown"
          data-selected={isSelected}
          role="group"
          aria-label={`Unknown, missing window data, ${startTime} to ${endTime}, ${durationLabel}`}
        >
          <span className={styles.cardIcon} data-tone="unknown">
            <DayReviewIcon name="unknown" />
          </span>
          <span className={styles.cardMain}>
            <span className={styles.cardHeadingRow}>
              <strong className={styles.gapTitle}>Unknown</strong>
              <span className={styles.cardMetaText}>No window data</span>
            </span>
            {continuation !== null && (
              <span className={styles.cardContinuation}>{continuation}</span>
            )}
          </span>
          <span className={styles.cardTimeRange}>
            {startTime} – {endTime}
          </span>
          <span className={styles.cardDuration}>{durationLabel}</span>
          {editHandlers !== undefined && span.durationMs >= 1000 && (
            <div className={styles.gapActions}>
              <button
                type="button"
                className={styles.gapActionButton}
                aria-label={`Add entry for unknown gap ${startTime} to ${endTime}`}
                disabled={editHandlers.isMutating}
                data-edit-start={span.start}
                onClick={(event) =>
                  editHandlers.onCreateFromSpan(event.currentTarget, {
                    originLabel: `From unknown gap ${startTime} – ${endTime}`,
                    suggestedLabel: "",
                    startIso: span.start,
                    endIso: span.end,
                  })
                }
              >
                Add entry
              </button>
            </div>
          )}
        </div>
      </TimelineRowFrame>
    );
  }

  const sourceCountLabel =
    span.sources.length === 1 ? "1 window" : `${String(span.sources.length)} windows`;

  return (
    <TimelineRowFrame
      spanIndex={spanIndex}
      startTime={startTime}
      destinationMarker={destinationMarker}
      activeGesture={gesture.activeGesture}
      reportingTimeZone={reportingTimeZone}
      baseLocalDate={baseLocalDate}
      rangeEndIso={rangeEndIso}
      {...(unknownBatchSelect !== undefined ? { batchSelect: unknownBatchSelect } : {})}
    >
      <div
        className={styles.cardShell}
        data-kind="unknown"
        data-expanded={isExpanded}
        data-selected={isSelected}
      >
        <button
          type="button"
          className={styles.cardTrigger}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          onClick={onToggle}
        >
          <span className={styles.cardIcon} data-tone="unknown">
            <DayReviewIcon name="unknown" />
          </span>
          <span className={styles.cardMain}>
            <span className={styles.cardHeadingRow}>
              <strong className={styles.cardTitle}>Unknown</strong>
              <span className={styles.cardPill}>No idle status</span>
              <span className={styles.cardMetaText}>{sourceCountLabel}</span>
            </span>
            {continuation !== null && <span className={styles.cardContinuation}>{continuation}</span>}
          </span>
          <span className={styles.cardTimeRange}>
            {startTime} – {endTime}
          </span>
          <span className={styles.cardDuration}>{durationLabel}</span>
          <span className={styles.cardChevron}>
            <DayReviewIcon name={isExpanded ? "up" : "down"} />
          </span>
        </button>

        {isExpanded && (
          <div id={detailsId} className={styles.cardDetails}>
            <p className={styles.unknownExplain}>
              Window evidence was captured without idle confirmation, so this span is excluded from
              the Observed active total.
            </p>
            <WatcherDetails start={span.start} end={span.end} zone={reportingTimeZone} />
            <SourceEvidenceList
              sources={span.sources}
              reportingTimeZone={reportingTimeZone}
              rangeEndIso={rangeEndIso}
              showAppName={true}
            />
            {editHandlers !== undefined && (
              <div
                className={styles.cardActionRow}
                role="group"
                aria-label={`Edit actions for unknown span ${startTime} to ${endTime}`}
              >
                <button
                  type="button"
                  className={styles.cardActionButton}
                  disabled={editHandlers.isMutating}
                  data-edit-start={span.start}
                  onClick={(event) =>
                    editHandlers.onCreateFromSpan(event.currentTarget, {
                      originLabel: `From unknown interval ${startTime} – ${endTime}`,
                      suggestedLabel: span.sources[0]?.app ?? "",
                      startIso: span.start,
                      endIso: span.end,
                    })
                  }
                >
                  <DayReviewIcon name="plus" />
                  Create entry from interval
                </button>
                <button
                  type="button"
                  className={styles.cardDangerButton}
                  disabled={editHandlers.isMutating}
                  onClick={() =>
                    editHandlers.onHideCaptured({
                      startIso: span.start,
                      endIso: span.end,
                      sourceAnchors: toMinimalSourceAnchors(span.sources),
                    })
                  }
                >
                  <DayReviewIcon name="hidden" />
                  Hide interval
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </TimelineRowFrame>
  );
});

// Selection changes the parent callbacks but not their meaning for a mounted row.
// Forward events to the latest committed handlers without hiding changes to row data.
function useRowActions(handlers: TimelineCardEditHandlers | undefined) {
  const latest = useRef(handlers);
  useLayoutEffect(() => { latest.current = handlers; }, [handlers]);
  const savedEntries = handlers?.savedEntries;
  const isMutating = handlers?.isMutating;
  const hasOpenWorkBlockEditor = handlers?.onOpenWorkBlockEditor !== undefined;
  const hasUpdateWorkBlock = handlers?.onUpdateWorkBlock !== undefined;
  const hasRepairCorrections = handlers?.onRepairCorrections !== undefined;
  return useMemo<TimelineCardEditHandlers | undefined>(() => {
    if (savedEntries === undefined || isMutating === undefined) return undefined;
    return {
      savedEntries,
      isMutating,
      onCreateFromSpan: (...args) => latest.current?.onCreateFromSpan(...args),
      onCorrectCaptured: (...args) => latest.current?.onCorrectCaptured(...args),
      onHideCaptured: (...args) => latest.current?.onHideCaptured(...args),
      onEditEntry: (...args) => latest.current?.onEditEntry(...args),
      onSplitEntry: (...args) => latest.current?.onSplitEntry(...args),
      onMergeEntry: (...args) => latest.current?.onMergeEntry(...args),
      onDeleteEntry: (...args) => latest.current?.onDeleteEntry(...args),
      onRestoreSpan: (...args) => latest.current?.onRestoreSpan(...args),
      onUpdateEntryOrganization: (...args) => latest.current?.onUpdateEntryOrganization(...args),
      onSetSpanFieldOverride: (...args) => latest.current?.onSetSpanFieldOverride(...args),
      onBatchAssign: (...args) => latest.current?.onBatchAssign(...args),
      ...(hasOpenWorkBlockEditor
        ? {
            onOpenWorkBlockEditor: (trigger, target) =>
              latest.current?.onOpenWorkBlockEditor?.(trigger, target),
          }
        : {}),
      ...(hasUpdateWorkBlock
        ? {
            onUpdateWorkBlock: (blockId, request, msg) =>
              latest.current?.onUpdateWorkBlock?.(blockId, request, msg),
          }
        : {}),
      ...(hasRepairCorrections
        ? {
            onRepairCorrections: (ids) => latest.current?.onRepairCorrections?.(ids),
          }
        : {}),
      onCommitGesture: (...args) => latest.current?.onCommitGesture(...args),
    };
  }, [isMutating, savedEntries, hasOpenWorkBlockEditor, hasUpdateWorkBlock, hasRepairCorrections]);
}

/**
 * A busy day mounts its rows in steps, so the list shows at once and input runs between the steps. Every row
 * still ends up in the page, so Tab, find in page and screen readers reach the whole list.
 */
export const STEPPED_ROWS_FROM = 400;
const FIRST_ROWS = 120;
const ROWS_PER_STEP = 300;
/** Rows that mount after the selected one, so landing on it also shows what follows. */
const ROWS_AFTER_SELECTED = 40;

const noEntries: readonly SavedTimelineEntryV1[] = [];
const noProjects: readonly ProjectV1[] = [];
const noCategories: readonly CategoryV1[] = [];
const noWorkBlocks: readonly CapturedWorkBlockV1[] = [];
const ignoreGesture = () => undefined;

function formatFoldedGapsLine(
  count: number,
  durationMs: number,
  settingSeconds: number,
  shown: boolean,
): string {
  const countText = count.toLocaleString("en-US");
  const noun = count === 1 ? "gap" : "gaps";
  const limit = settingSeconds === 1 ? "under a second" : `under ${String(settingSeconds)} seconds`;
  const total = formatDurationMs(durationMs);
  return shown
    ? `Showing ${countText} ${noun} ${limit}, ${total} in all`
    : `${countText} ${noun} ${limit} folded, ${total} in all`;
}

export function TimelineCardList({
  deviceId,
  spans,
  workBlocks = noWorkBlocks,
  reportingTimeZone,
  rangeStartIso,
  rangeEndIso,
  projects = noProjects,
  categories = noCategories,
  organizationFilter = EMPTY_ORGANIZATION_FILTER,
  selectedInterval,
  onSelectInterval,
  savedScrollTopRef,
  focusOnArrival,
  onScrollTopChange,
  editHandlers: handlers,
  selection: sharedSelection,
  onSelectionChange,
  foldBelowMs = 0,
  foldSettingSeconds,
  showFoldedGaps = false,
  onToggleFoldedGaps,
}: TimelineCardListProps) {
  const editHandlers = useRowActions(handlers);
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [ownSelection, setOwnSelection] = useState<DaySelection>(EMPTY_DAY_SELECTION);
  const selection = sharedSelection ?? ownSelection;
  const updateSelection = onSelectionChange ?? setOwnSelection;
  const selectedBatchKeys = selection;
  const batchAnchorIndexRef = useRef<number | null>(null);
  const spansRef = useRef(spans);
  const foldBelowMsRef = useRef(foldBelowMs);
  const selectedIntervalRef = useRef(selectedInterval);
  useLayoutEffect(() => {
    spansRef.current = spans;
    foldBelowMsRef.current = foldBelowMs;
    selectedIntervalRef.current = selectedInterval;
  }, [spans, foldBelowMs, selectedInterval]);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pendingArrival = useRef(focusOnArrival ? selectedInterval : null);
  const pendingScrollAnchorRef = useRef<{
    readonly spanIndex: number;
    readonly offsetFromTop: number;
    readonly page: boolean;
  } | null>(null);
  const baseLocalDate = formatLocalDateInTimeZone(Date.parse(rangeStartIso), reportingTimeZone);
  const [steppedRows, setSteppedRows] = useState(() =>
    spans.length < STEPPED_ROWS_FROM ? Number.POSITIVE_INFINITY : FIRST_ROWS);
  const selectedIndex = useMemo(
    () => (selectedInterval ? spans.findIndex((span) => isSpanSelectedInDay(span, baseLocalDate, selectedInterval)) : -1),
    [spans, baseLocalDate, selectedInterval],
  );
  // The selected row always mounts, so a landing from Find time, Week or the strip finds it in the same render.
  // Mounted rows stay mounted: moving the selection up or clearing it must not pull rows out from under the reader.
  const selectedFloor = selectedIndex + 1 + ROWS_AFTER_SELECTED;
  if (selectedFloor > steppedRows) setSteppedRows(selectedFloor);
  const mountedRows = Math.min(spans.length, Math.max(steppedRows, selectedFloor));
  const fillingIn = mountedRows < spans.length;
  useEffect(() => {
    if (!fillingIn) return;
    const timer = window.setTimeout(() => startTransition(() => setSteppedRows((count) => count + ROWS_PER_STEP)), 0);
    return () => window.clearTimeout(timer);
  }, [fillingIn, steppedRows]);
  // A busy day's rows settle two frames after they mount: the first frame lays them out, so the browser records
  // their real height, and only then may they skip layout off screen. React doesn't own the attribute.
  const busy = spans.length >= STEPPED_ROWS_FROM;
  useEffect(() => {
    if (!busy) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        for (const row of viewportRef.current?.querySelectorAll(`.${styles.timelineRow}:not([data-settled])`) ?? []) {
          row.setAttribute("data-settled", "");
        }
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [busy, mountedRows, spans, foldBelowMs]);
  const projectById = useMemo(() => new Map(projects.map((item) => [item.id, item])), [projects]);
  const categoryById = useMemo(() => new Map(categories.map((item) => [item.id, item])), [categories]);
  const isFiltered = hasActiveOrganizationFilter(organizationFilter);
  const settingSeconds =
    foldSettingSeconds ?? (foldBelowMs > 0 ? Math.round(foldBelowMs / 1000) : 0);
  const settingMs = settingSeconds * 1000;
  const foldedSummary = useMemo(() => {
    if (settingMs <= 0) return { count: 0, durationMs: 0 };
    if (showFoldedGaps) return foldedGaps(spans, settingMs);
    return foldedGaps(spans, foldBelowMs, (span) =>
      isSpanSelectedInDay(span, baseLocalDate, selectedInterval),
    );
  }, [settingMs, showFoldedGaps, spans, foldBelowMs, baseLocalDate, selectedInterval]);

  function captureTopRowAnchor(nextFoldBelowMs: number): void {
    const container = viewportRef.current;
    if (container === null) return;
    const isPageScroll = getComputedStyle(container).overflowY === "visible";
    const viewportTop = isPageScroll ? 0 : container.getBoundingClientRect().top;
    const renderedRows = container.querySelectorAll<HTMLElement>(
      `.${styles.timelineRow}[data-span-index]`,
    );
    let anchorEl: HTMLElement | null = null;
    for (const row of renderedRows) {
      if (row.getBoundingClientRect().bottom > viewportTop) {
        anchorEl = row;
        break;
      }
    }
    anchorEl ??= renderedRows[0] ?? null;
    if (anchorEl === null) return;
    let spanIndex = Number(anchorEl.dataset["spanIndex"]);
    if (!Number.isInteger(spanIndex) || spanIndex < 0 || spanIndex >= spans.length) return;
    if (nextFoldBelowMs > 0) {
      const targetSpan = spans[spanIndex];
      if (
        targetSpan !== undefined &&
        isFoldedGap(targetSpan, nextFoldBelowMs) &&
        !isSpanSelectedInDay(targetSpan, baseLocalDate, selectedInterval)
      ) {
        let replacement = -1;
        for (let i = spanIndex + 1; i < spans.length; i += 1) {
          const candidate = spans[i];
          if (
            candidate !== undefined &&
            (!isFoldedGap(candidate, nextFoldBelowMs) ||
              isSpanSelectedInDay(candidate, baseLocalDate, selectedInterval))
          ) {
            replacement = i;
            break;
          }
        }
        if (replacement < 0) {
          for (let i = spanIndex - 1; i >= 0; i -= 1) {
            const candidate = spans[i];
            if (
              candidate !== undefined &&
              (!isFoldedGap(candidate, nextFoldBelowMs) ||
                isSpanSelectedInDay(candidate, baseLocalDate, selectedInterval))
            ) {
              replacement = i;
              break;
            }
          }
        }
        if (replacement < 0) return;
        const replacementEl = container.querySelector<HTMLElement>(
          `.${styles.timelineRow}[data-span-index="${String(replacement)}"]`,
        );
        if (replacementEl === null) return;
        anchorEl = replacementEl;
        spanIndex = replacement;
      }
    }
    pendingScrollAnchorRef.current = {
      spanIndex,
      offsetFromTop: anchorEl.getBoundingClientRect().top - viewportTop,
      page: isPageScroll,
    };
  }

  // Keep the row at the top of the list in view when Show gaps or Fold gaps inserts or removes rows above it.
  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    if (anchor === null) return;
    pendingScrollAnchorRef.current = null;
    const container = viewportRef.current;
    if (container === null) return;
    const row = container.querySelector<HTMLElement>(
      `.${styles.timelineRow}[data-span-index="${String(anchor.spanIndex)}"]`,
    );
    if (row === null) return;
    const viewportTop = anchor.page ? 0 : container.getBoundingClientRect().top;
    const delta = row.getBoundingClientRect().top - viewportTop - anchor.offsetFromTop;
    if (delta === 0) return;
    if (anchor.page) {
      window.scrollTo(0, Math.max(0, window.scrollY + delta));
    } else {
      container.scrollTop = Math.max(0, container.scrollTop + delta);
    }
  }, [foldBelowMs]);

  // A saved position only means something against the full list, so on its first layout a busy day mounts every row
  // and restores the position after that render, which a layout effect's update still lands before paint.
  const restoreAfterFill = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    const container = viewportRef.current;
    if (container === null) return;
    if (restoreAfterFill.current === null) {
      restoreAfterFill.current = fillingIn && savedTopFor(savedScrollTopRef, container) !== null;
      if (restoreAfterFill.current) setSteppedRows(Number.POSITIVE_INFINITY);
      return;
    }
    if (restoreAfterFill.current && !fillingIn) {
      restoreAfterFill.current = false;
      restoreSavedTop(savedScrollTopRef, container);
    }
  }, [savedScrollTopRef, fillingIn]);

  useLayoutEffect(() => {
    const container = viewportRef.current;
    if (container === null || restoreAfterFill.current) {
      return;
    }
    if (restoreSavedTop(savedScrollTopRef, container)) {
      return;
    }
    if (!selectedInterval || pendingArrival.current === selectedInterval) return;
    const selectedEl = container.querySelector('[data-selected="true"]');
    if (selectedEl instanceof HTMLElement && typeof selectedEl.scrollIntoView === "function") {
      selectedEl.scrollIntoView({ block: "center" });
    }
  }, [savedScrollTopRef, selectedInterval]);

  // The cached day can predate an interval created in another tab. Only the
  // original target may claim focus when the fresh read fills in the row.
  useLayoutEffect(() => {
    if (!pendingArrival.current) return;
    if (pendingArrival.current !== selectedInterval) {
      pendingArrival.current = null;
      return;
    }
    const row = viewportRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    const target = row?.querySelector<HTMLButtonElement>("button:enabled") ?? row?.closest("li");
    if (!row || !target) return;
    pendingArrival.current = null;
    row.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  }, [spans, selectedInterval]);

  const gesture = useTimelineGesture({
    deviceId,
    dayRangeStartIso: rangeStartIso,
    dayRangeEndIso: rangeEndIso,
    savedEntries: editHandlers?.savedEntries ?? noEntries,
    disabled: editHandlers === undefined || editHandlers.isMutating,
    viewportRef,
    onCommit: editHandlers?.onCommitGesture ?? ignoreGesture,
  });

  const activeGesture = gesture.activeGesture;
  const draggedIndex =
    activeGesture !== null
      ? spans.findIndex((span) => getTimelineRowKey(span) === activeGesture.target.spanKey)
      : -1;
  const destinationSlotIndex =
    activeGesture !== null
      ? computeGestureDestinationSlotIndex(
          spans,
          draggedIndex,
          activeGesture.preview.kind,
          activeGesture.preview.nextStart,
          activeGesture.preview.nextEnd,
        )
      : -1;
  const conflictingEntryIds = new Set(
    activeGesture !== null
      ? activeGesture.preview.conflicts.map((conflict) => conflict.entryId)
      : [],
  );

  // Move a drop marker that would sit on a folded row to the next shown row, or to the bottom of
  // the previous shown row at the end of the day.
  let markerTarget: { readonly index: number; readonly position: "top" | "bottom" } | null = null;
  if (activeGesture !== null && activeGesture.preview.changed && destinationSlotIndex >= 0) {
    let nextShown = -1;
    for (let i = destinationSlotIndex; i < spans.length; i += 1) {
      const candidate = spans[i];
      if (candidate !== undefined && (!isFoldedGap(candidate, foldBelowMs) || i === selectedIndex)) {
        nextShown = i;
        break;
      }
    }
    if (nextShown >= 0) {
      markerTarget = { index: nextShown, position: "top" };
    } else {
      for (let i = Math.min(destinationSlotIndex, spans.length) - 1; i >= 0; i -= 1) {
        const candidate = spans[i];
        if (candidate !== undefined && (!isFoldedGap(candidate, foldBelowMs) || i === selectedIndex)) {
          markerTarget = { index: i, position: "bottom" };
          break;
        }
      }
    }
  }

  function getMarkerForIndex(index: number): "top" | "bottom" | null {
    return markerTarget !== null && markerTarget.index === index ? markerTarget.position : null;
  }

  const select = useTimelineCallback(onSelectInterval);
  const rows = useMemo(
    () =>
      spans.map((span, index) => {
        const spanKey = getTimelineRowKey(span);
        function onToggle() {
          select({
            localDate: baseLocalDate,
            selectionKey: getTimelineSpanSelectionKey(span),
            continuationGroupId: getTimelineSpanContinuationGroupId(span),
          });
          setExpandedKeys((current) => {
            const next = new Set(current);
            if (next.has(spanKey)) next.delete(spanKey);
            else next.add(spanKey);
            return next;
          });
        }
        function onToggleBatchSelect(shiftKey: boolean) {
          const anchor = batchAnchorIndexRef.current;
          batchAnchorIndexRef.current = index;
          updateSelection((current) => {
            const next = new Set(current);
            if (shiftKey && anchor !== null && anchor >= 0 && anchor < spansRef.current.length) {
              const lo = Math.min(anchor, index);
              const hi = Math.max(anchor, index);
              const adding = !current.has(spanKey);
              for (let i = lo; i <= hi; i += 1) {
                const target = spansRef.current[i];
                if (target !== undefined) {
                  if (
                    i !== index &&
                    isFoldedGap(target, foldBelowMsRef.current) &&
                    !isSpanSelectedInDay(target, baseLocalDate, selectedIntervalRef.current)
                  ) {
                    continue;
                  }
                  const key = getTimelineRowKey(target);
                  if (adding) next.add(key);
                  else next.delete(key);
                }
              }
            } else if (next.has(spanKey)) {
              next.delete(spanKey);
            } else {
              next.add(spanKey);
            }
            return next;
          });
        }
        return { span, spanKey, onToggle, onToggleBatchSelect };
      }),
    [spans, baseLocalDate, select, updateSelection],
  );

  return (
    <div
      ref={viewportRef}
      className={styles.timelineViewport}
      role="region"
      aria-label="Day timeline"
      onScroll={(event) => {
        onScrollTopChange?.(event.currentTarget.scrollTop);
        gesture.handleViewportScroll();
      }}
    >
      {editHandlers !== undefined && (
        <SelectionBatchBar
          spans={spans}
          selection={selection}
          foldBelowMs={foldBelowMs}
          selectedInterval={selectedInterval}
          workBlocks={workBlocks}
          deviceId={deviceId}
          projects={projects}
          categories={categories}
          zone={reportingTimeZone}
          localDate={baseLocalDate}
          editHandlers={editHandlers}
          testId="intervals-batch-assign-bar"
          onClear={() => {
            updateSelection(() => EMPTY_DAY_SELECTION);
            batchAnchorIndexRef.current = null;
          }}
        />
      )}
      {foldedSummary.count > 0 && (
        <div className={styles.foldedGapsBar} data-testid="folded-gaps-bar">
          <span className={styles.foldedGapsText} role="status" aria-atomic="true">
            {formatFoldedGapsLine(
              foldedSummary.count,
              foldedSummary.durationMs,
              settingSeconds,
              showFoldedGaps,
            )}
          </span>
          {onToggleFoldedGaps !== undefined && (
            <button
              type="button"
              className={`${styles.gapActionButton} ${styles.foldedGapsButton}`}
              onClick={() => {
                captureTopRowAnchor(showFoldedGaps ? settingMs : 0);
                onToggleFoldedGaps();
              }}
            >
              {showFoldedGaps ? "Fold gaps" : "Show gaps"}
            </button>
          )}
        </div>
      )}
      <ul className={styles.timelineList} data-filtered={isFiltered} aria-busy={fillingIn}>
        {(fillingIn ? rows.slice(0, mountedRows) : rows).map(({ span, spanKey, onToggle, onToggleBatchSelect }, index) => {
          const isSelected = isSpanSelectedInDay(span, baseLocalDate, selectedInterval);
          if (isFoldedGap(span, foldBelowMs) && !isSelected) {
            return null;
          }
          const isExpanded = expandedKeys.has(spanKey);
          const isBatchSelected = editHandlers !== undefined && selectedBatchKeys.has(spanKey);
          const destinationMarker = getMarkerForIndex(index);
          const isFilterMatch = matchesOrganizationFilter(span, organizationFilter);

          if (span.kind === "manual-entry") {
            return (
              <ManualEntrySpanRow
                key={spanKey}
                span={span}
                spanIndex={index}
                spanKey={spanKey}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                projects={projects}
                categories={categories}
                projectById={projectById}
                categoryById={categoryById}
                isFiltered={isFiltered}
                isFilterMatch={isFilterMatch}
                isExpanded={isExpanded}
                isSelected={isSelected}
                isBatchSelected={isBatchSelected}
                onToggle={onToggle}
                onBatchSelectToggle={onToggleBatchSelect}
                editHandlers={editHandlers}
                gesture={gesture}
                isConflictTarget={conflictingEntryIds.has(span.entryId)}
                destinationMarker={destinationMarker}
              />
            );
          }

          if (span.kind === "hidden") {
            return (
              <HiddenSpanRow
                key={spanKey}
                span={span}
                spanIndex={index}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                isSelected={isSelected}
                isBatchSelected={isBatchSelected}
                onBatchSelectToggle={onToggleBatchSelect}
                editHandlers={editHandlers}
                gesture={gesture}
                destinationMarker={destinationMarker}
              />
            );
          }

          if (span.kind === "active") {
            return (
              <ActiveSpanRow
                key={spanKey}
                span={span}
                spanIndex={index}
                spanKey={spanKey}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                projects={projects}
                categories={categories}
                projectById={projectById}
                categoryById={categoryById}
                isFiltered={isFiltered}
                isFilterMatch={isFilterMatch}
                isExpanded={isExpanded}
                isSelected={isSelected}
                isBatchSelected={isBatchSelected}
                onToggle={onToggle}
                onBatchSelectToggle={onToggleBatchSelect}
                editHandlers={editHandlers}
                gesture={gesture}
                destinationMarker={destinationMarker}
              />
            );
          }

          if (span.kind === "idle") {
            return (
              <IdleSpanRow
                key={spanKey}
                span={span}
                spanIndex={index}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                isSelected={isSelected}
                isBatchSelected={isBatchSelected}
                onBatchSelectToggle={onToggleBatchSelect}
                editHandlers={editHandlers}
                gesture={gesture}
                destinationMarker={destinationMarker}
              />
            );
          }

          return (
            <UnknownSpanRow
              key={spanKey}
              span={span}
              spanIndex={index}
              reportingTimeZone={reportingTimeZone}
              baseLocalDate={baseLocalDate}
              rangeEndIso={rangeEndIso}
              isExpanded={isExpanded}
              isSelected={isSelected}
              isBatchSelected={isBatchSelected}
              onToggle={onToggle}
              onBatchSelectToggle={onToggleBatchSelect}
              editHandlers={editHandlers}
              gesture={gesture}
              destinationMarker={destinationMarker}
            />
          );
        })}
      </ul>

      {activeGesture !== null && (
        <GestureGhostPreview
          activeGesture={activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
          onApply={gesture.commitKeyboardGesture}
          onCancel={gesture.cancelGesture}
        />
      )}
    </div>
  );
}
