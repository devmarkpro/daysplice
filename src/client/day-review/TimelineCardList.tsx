import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type {
  ActiveTimelineSpanV1,
  AnchorSourceStatusV1,
  EditedTimelineSpanV1,
  IdleTimelineSpanV1,
  IntervalSourceReferenceV1,
  SavedTimelineEntryV1,
  SourceAnchorV1,
  UnknownTimelineSpanV1,
} from "../../contracts/index.ts";
import {
  canMergeSavedEntry,
  canSplitSavedEntry,
  computeGestureDestinationSlotIndex,
  DEFAULT_GESTURE_SNAP_MS,
  FINE_GESTURE_SNAP_MS,
  formatDurationMs,
  formatExactDurationMs,
  formatLocalDateInTimeZone,
  formatLocalDateTimePreview,
  formatLocalTimeInTimeZone,
  type TimelineGestureKind,
  type TimelineGesturePreview,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";
import {
  useTimelineGesture,
  type ActiveTimelineGesture,
  type TimelineGestureTarget,
} from "./useTimelineGesture.ts";

type ManualEntrySpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "manual-entry" }>;
type HiddenSpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "hidden" }>;

const MOVE_NUDGE_MS = 15 * 60_000;
const EDGE_NUDGE_MS = DEFAULT_GESTURE_SNAP_MS;

export interface TimelineCardEditHandlers {
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly isMutating: boolean;
  readonly onCreateFromSpan: (params: {
    readonly originLabel: string;
    readonly suggestedLabel: string;
    readonly startIso: string;
    readonly endIso: string;
  }) => void;
  readonly onCorrectCaptured: (params: {
    readonly originLabel: string;
    readonly suggestedLabel: string;
    readonly anchorStart: string;
    readonly anchorEnd: string;
    readonly sourceAnchors: readonly SourceAnchorV1[];
  }) => void;
  readonly onHideCaptured: (params: {
    readonly startIso: string;
    readonly endIso: string;
    readonly sourceAnchors: readonly SourceAnchorV1[];
  }) => void;
  readonly onEditEntry: (entry: SavedTimelineEntryV1) => void;
  readonly onSplitEntry: (entry: SavedTimelineEntryV1) => void;
  readonly onMergeEntry: (entry: SavedTimelineEntryV1) => void;
  readonly onDeleteEntry: (entryId: string) => void;
  readonly onRestoreSpan: (params: {
    readonly hiddenSpanId?: string;
    readonly entryId?: string;
  }) => void;
  readonly onCommitGesture: (
    target: TimelineGestureTarget,
    preview: TimelineGesturePreview,
  ) => void;
}

export interface TimelineCardListProps {
  readonly deviceId: string;
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly reportingTimeZone: string;
  readonly rangeStartIso: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
}

type GestureController = ReturnType<typeof useTimelineGesture>;

function getSpanKey(span: EditedTimelineSpanV1): string {
  if (span.kind === "manual-entry") {
    return `manual:${span.entryId}`;
  }
  if (span.kind === "hidden") {
    return `hidden:${span.hiddenSpanId}:${span.start}:${span.end}`;
  }
  if (span.kind === "active") {
    return `active:${span.start}:${span.end}:${span.app}`;
  }
  if (span.kind === "unknown") {
    return `unknown:${span.reason}:${span.start}:${span.end}`;
  }
  return `idle:${span.start}:${span.end}`;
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

function toMinimalSourceAnchors(sources: readonly IntervalSourceReferenceV1[]): SourceAnchorV1[] {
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
  return anchors;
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
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Move ${label} 15 minutes earlier`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "move", -MOVE_NUDGE_MS)}
      >
        Move −15m
      </button>
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Move ${label} 15 minutes later`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "move", MOVE_NUDGE_MS)}
      >
        Move +15m
      </button>
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Resize start of ${label} 5 minutes earlier`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "resize-start", -EDGE_NUDGE_MS)}
      >
        Start −5m
      </button>
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Resize start of ${label} 5 minutes later`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "resize-start", EDGE_NUDGE_MS)}
      >
        Start +5m
      </button>
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Resize end of ${label} 5 minutes earlier`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "resize-end", -EDGE_NUDGE_MS)}
      >
        End −5m
      </button>
      <button
        type="button"
        className={styles.nudgeButton}
        aria-label={`Resize end of ${label} 5 minutes later`}
        disabled={disabled}
        onClick={() => gesture.nudgeByKeyboard(target, "resize-end", EDGE_NUDGE_MS)}
      >
        End +5m
      </button>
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
  return (
    <>
      <span
        aria-hidden="true"
        className={styles.resizeHandleTop}
        title="Drag top edge to resize start (Hold Shift for 1m snap)"
        data-gesture-handle="resize-start"
        onPointerDown={(event) => gesture.startPointerGesture(event, target, "resize-start")}
        onPointerMove={gesture.handlePointerMove}
        onPointerUp={gesture.handlePointerUp}
        onPointerCancel={gesture.handlePointerCancel}
        onLostPointerCapture={gesture.handleLostPointerCapture}
      />
      <span
        aria-hidden="true"
        className={styles.resizeHandleBottom}
        title="Drag bottom edge to resize end (Hold Shift for 1m snap)"
        data-gesture-handle="resize-end"
        onPointerDown={(event) => gesture.startPointerGesture(event, target, "resize-end")}
        onPointerMove={gesture.handlePointerMove}
        onPointerUp={gesture.handlePointerUp}
        onPointerCancel={gesture.handlePointerCancel}
        onLostPointerCapture={gesture.handleLostPointerCapture}
      />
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
        const startTime = formatLocalTimeInTimeZone(source.start, reportingTimeZone);
        const endTime = formatLocalTimeInTimeZone(source.end, reportingTimeZone, {
          isRangeEnd: true,
          rangeEndIso,
        });
        const originalStartTime = formatLocalTimeInTimeZone(source.originalStart, reportingTimeZone);
        const originalEndTime = formatLocalTimeInTimeZone(source.originalEnd, reportingTimeZone);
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

function ManualEntrySpanRow({
  span,
  spanKey,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
  gesture,
  isConflictTarget,
  destinationMarker,
}: {
  readonly span: ManualEntrySpanV1;
  readonly spanKey: string;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly isConflictTarget: boolean;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const startTime = formatLocalTimeInTimeZone(span.start, reportingTimeZone);
  const endTime = formatLocalTimeInTimeZone(span.end, reportingTimeZone, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);
  const sourceStatusLabel = formatSourceStatusLabel(span.sourceStatus);

  const savedEntry = editHandlers?.savedEntries.find((entry) => entry.id === span.entryId);
  const canSplit = savedEntry !== undefined && canSplitSavedEntry(savedEntry);
  const canMerge =
    savedEntry !== undefined &&
    editHandlers !== undefined &&
    canMergeSavedEntry(savedEntry, editHandlers.savedEntries);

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
    <li className={styles.timelineRow}>
      {destinationMarker !== null && gesture.activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={gesture.activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div
        className={styles.cardShell}
        data-kind="manual-entry"
        data-expanded={isExpanded}
        data-draggable={gestureTarget !== null}
        data-dragging={isDraggingThis}
        data-conflict-target={isConflictTarget}
      >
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
            <span className={styles.cardIcon} data-tone="manual">
              <DayReviewIcon name="manual" />
            </span>
            <span className={styles.cardMain}>
              <span className={styles.cardHeadingRow}>
                <strong className={styles.cardTitle}>{span.label}</strong>
                <span className={styles.manualPill}>
                  {span.entryKind === "correction" ? "Correction" : "Manual"}
                </span>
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
        </button>

        {isExpanded && (
          <div id={detailsId} className={styles.cardDetails}>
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
                  disabled={editHandlers.isMutating}
                  onClick={() => editHandlers.onEditEntry(savedEntry)}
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
                    onClick={() => editHandlers.onSplitEntry(savedEntry)}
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
                    onClick={() => editHandlers.onMergeEntry(savedEntry)}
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
    </li>
  );
}

function HiddenSpanRow({
  span,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: HiddenSpanV1;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const startTime = formatLocalTimeInTimeZone(span.start, reportingTimeZone);
  const endTime = formatLocalTimeInTimeZone(span.end, reportingTimeZone, {
    isRangeEnd: true,
    rangeEndIso,
  });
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
    <li className={styles.timelineRow}>
      {destinationMarker !== null && gesture.activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={gesture.activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div
        className={styles.gapCard}
        data-kind="hidden"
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
              onClick={() =>
                editHandlers.onCreateFromSpan({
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
    </li>
  );
}

function ActiveSpanRow({
  span,
  spanKey,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: ActiveTimelineSpanV1;
  readonly spanKey: string;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const startTime = formatLocalTimeInTimeZone(span.start, reportingTimeZone);
  const endTime = formatLocalTimeInTimeZone(span.end, reportingTimeZone, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const durationLabel = formatDurationMs(span.durationMs);
  const sourceCountLabel =
    span.sources.length === 1 ? "1 window" : `${String(span.sources.length)} windows`;
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);

  const gestureTarget: TimelineGestureTarget | null =
    editHandlers !== undefined
      ? {
          targetKind: "captured-active",
          spanKey,
          app: span.app,
          label: span.app,
          originalStart: span.start,
          originalEnd: span.end,
          sourceAnchors: toMinimalSourceAnchors(span.sources),
        }
      : null;

  const isDraggingThis = gesture.activeGesture?.target.spanKey === spanKey;

  return (
    <li className={styles.timelineRow}>
      {destinationMarker !== null && gesture.activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={gesture.activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div
        className={styles.cardShell}
        data-kind="active"
        data-expanded={isExpanded}
        data-draggable={gestureTarget !== null}
        data-dragging={isDraggingThis}
      >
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
            <span className={styles.cardIcon} data-tone="active">
              <DayReviewIcon name="active" />
            </span>
            <span className={styles.cardMain}>
              <span className={styles.cardHeadingRow}>
                <strong className={styles.cardTitle}>{span.app}</strong>
                <span className={styles.cardPill}>Active</span>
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
            <SourceEvidenceList
              sources={span.sources}
              reportingTimeZone={reportingTimeZone}
              rangeEndIso={rangeEndIso}
              showAppName={false}
            />
            {gestureTarget !== null && editHandlers !== undefined && (
              <KeyboardNudgeBar
                label={span.app}
                target={gestureTarget}
                disabled={editHandlers.isMutating}
                gesture={gesture}
              />
            )}
            {editHandlers !== undefined && (
              <div
                className={styles.cardActionRow}
                role="group"
                aria-label={`Edit actions for ${span.app} ${startTime} to ${endTime}`}
              >
                <button
                  type="button"
                  className={styles.cardActionButton}
                  disabled={editHandlers.isMutating}
                  onClick={() =>
                    editHandlers.onCreateFromSpan({
                      originLabel: `From captured ${span.app} (${startTime} – ${endTime})`,
                      suggestedLabel: span.app,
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
                  onClick={() =>
                    editHandlers.onCorrectCaptured({
                      originLabel: `Captured ${span.app} (${startTime} – ${endTime})`,
                      suggestedLabel: span.app,
                      anchorStart: span.start,
                      anchorEnd: span.end,
                      sourceAnchors: toMinimalSourceAnchors(span.sources),
                    })
                  }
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
    </li>
  );
}

function IdleSpanRow({
  span,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: IdleTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const startTime = formatLocalTimeInTimeZone(span.start, reportingTimeZone);
  const endTime = formatLocalTimeInTimeZone(span.end, reportingTimeZone, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);

  return (
    <li className={styles.timelineRow}>
      {destinationMarker !== null && gesture.activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={gesture.activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div
        className={styles.gapCard}
        data-kind="idle"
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
              onClick={() =>
                editHandlers.onCreateFromSpan({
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
    </li>
  );
}

function UnknownSpanRow({
  span,
  reportingTimeZone,
  baseLocalDate,
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
  gesture,
  destinationMarker,
}: {
  readonly span: UnknownTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly baseLocalDate: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gesture: GestureController;
  readonly destinationMarker: "top" | "bottom" | null;
}) {
  const detailsId = useId();
  const startTime = formatLocalTimeInTimeZone(span.start, reportingTimeZone);
  const endTime = formatLocalTimeInTimeZone(span.end, reportingTimeZone, {
    isRangeEnd: true,
    rangeEndIso,
  });
  const durationLabel = formatDurationMs(span.durationMs);
  const continuation = formatContinuationText(span.continuesBefore, span.continuesAfter);

  if (span.reason === "missing-window-data" || span.sources.length === 0) {
    return (
      <li className={styles.timelineRow}>
        {destinationMarker !== null && gesture.activeGesture !== null && (
          <DestinationSlotMarker
            position={destinationMarker}
            activeGesture={gesture.activeGesture}
            reportingTimeZone={reportingTimeZone}
            baseLocalDate={baseLocalDate}
            rangeEndIso={rangeEndIso}
          />
        )}
        <span className={styles.rulerTick} aria-hidden="true">
          {startTime}
        </span>
        <div
          className={styles.gapCard}
          data-kind="unknown"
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
          {editHandlers !== undefined && (
            <div className={styles.gapActions}>
              <button
                type="button"
                className={styles.gapActionButton}
                aria-label={`Add entry for unknown gap ${startTime} to ${endTime}`}
                disabled={editHandlers.isMutating}
                onClick={() =>
                  editHandlers.onCreateFromSpan({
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
      </li>
    );
  }

  const sourceCountLabel =
    span.sources.length === 1 ? "1 window" : `${String(span.sources.length)} windows`;

  return (
    <li className={styles.timelineRow}>
      {destinationMarker !== null && gesture.activeGesture !== null && (
        <DestinationSlotMarker
          position={destinationMarker}
          activeGesture={gesture.activeGesture}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={baseLocalDate}
          rangeEndIso={rangeEndIso}
        />
      )}
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div className={styles.cardShell} data-kind="unknown" data-expanded={isExpanded}>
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
                  onClick={() =>
                    editHandlers.onCreateFromSpan({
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
    </li>
  );
}

export function TimelineCardList({
  deviceId,
  spans,
  reportingTimeZone,
  rangeStartIso,
  rangeEndIso,
  editHandlers,
}: TimelineCardListProps) {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const viewportRef = useRef<HTMLDivElement>(null);
  const baseLocalDate = formatLocalDateInTimeZone(Date.parse(rangeStartIso), reportingTimeZone);

  const gesture = useTimelineGesture({
    deviceId,
    dayRangeStartIso: rangeStartIso,
    dayRangeEndIso: rangeEndIso,
    savedEntries: editHandlers?.savedEntries ?? [],
    disabled: editHandlers === undefined || editHandlers.isMutating,
    viewportRef,
    onCommit: (target, preview) => {
      editHandlers?.onCommitGesture(target, preview);
    },
  });

  const activeGesture = gesture.activeGesture;
  const draggedIndex =
    activeGesture !== null
      ? spans.findIndex((span) => getSpanKey(span) === activeGesture.target.spanKey)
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

  function getMarkerForIndex(index: number): "top" | "bottom" | null {
    if (activeGesture === null || !activeGesture.preview.changed) {
      return null;
    }
    if (index === destinationSlotIndex) {
      return "top";
    }
    if (destinationSlotIndex === spans.length && index === spans.length - 1) {
      return "bottom";
    }
    return null;
  }

  function toggleSpan(spanKey: string): void {
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(spanKey)) {
        next.delete(spanKey);
      } else {
        next.add(spanKey);
      }
      return next;
    });
  }

  return (
    <div
      ref={viewportRef}
      className={styles.timelineViewport}
      role="region"
      aria-label="Day timeline"
      onScroll={gesture.handleViewportScroll}
    >
      <div className={styles.privacyHint}>
        <DayReviewIcon name="lock" />
        <span>
          {editHandlers !== undefined
            ? "Window titles and entry notes stay hidden until expanded. Drag a card to move or drag its top/bottom edge to resize (or use Alt+Arrow / Alt+[ ] / Alt+- = keys)."
            : "Window titles and entry notes stay hidden until you expand a card."}
        </span>
      </div>

      <ul className={styles.timelineList}>
        {spans.map((span, index) => {
          const spanKey = getSpanKey(span);
          const isExpanded = expandedKeys.has(spanKey);
          const destinationMarker = getMarkerForIndex(index);

          if (span.kind === "manual-entry") {
            return (
              <ManualEntrySpanRow
                key={spanKey}
                span={span}
                spanKey={spanKey}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                isExpanded={isExpanded}
                onToggle={() => toggleSpan(spanKey)}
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
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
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
                spanKey={spanKey}
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
                isExpanded={isExpanded}
                onToggle={() => toggleSpan(spanKey)}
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
                reportingTimeZone={reportingTimeZone}
                baseLocalDate={baseLocalDate}
                rangeEndIso={rangeEndIso}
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
              reportingTimeZone={reportingTimeZone}
              baseLocalDate={baseLocalDate}
              rangeEndIso={rangeEndIso}
              isExpanded={isExpanded}
              onToggle={() => toggleSpan(spanKey)}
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
