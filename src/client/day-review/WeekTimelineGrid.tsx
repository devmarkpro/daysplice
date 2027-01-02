import { WatcherDetails } from "./WatcherDetails.tsx";
import { useTimelineCallback } from "./useTimelineCallback.ts";
import { toolIdentity } from "./toolIdentity.ts";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { createPortal } from "react-dom";
import {
  memo,
  useLayoutEffect,
  type RefObject,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type {
  CategoryV1,
  EditedTimelineSpanV1,
  ProjectV1,
  SavedTimelineEntryV1,
} from "../../contracts/index.ts";
import {
  buildWeeklyTimeGrid,
  canMergeSavedEntry,
  canSplitSavedEntry,
  DEFAULT_GESTURE_SNAP_MS,
  EMPTY_ORGANIZATION_FILTER,
  FINE_GESTURE_SNAP_MS,
  formatDurationMs,
  formatExactDurationMs,
  formatLocalDateTimePreview,
  formatExactLocalTimeInTimeZone,
  formatOrganizationLabel,
  formatShortLocalDateLabel,
  getDefaultNewEntryInterval,
  getSpanOrganization,
  getTimelineSpanContinuationGroupId,
  getZonedDateTimeParts,
  hasActiveOrganizationFilter,
  matchesOrganizationFilter,
  type EditedTimelineSpan,
  type TimelineGestureKind,
  type TimelineOrganizationFilter,
  type WeeklyDaySlice,
  type WeeklyGesturePreview,
  type WeeklyGridPlacement,
  type WeeklyTimelineSliceResult,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";
import { getOrganizationColorStyle } from "./organizationColors.ts";
import {
  AssignmentExplanationDetails,
  OrganizationAssignmentControls,
  OrganizationTagBadges,
} from "./OrganizationControls.tsx";
import { toMinimalSourceAnchors, type TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import type { TimelineViewBasis } from "./useDayReview.ts";
import {
  useWeekTimelineGesture,
  type ActiveWeekGesture,
  type WeekGestureTarget,
} from "./useWeekTimelineGesture.ts";

export interface SelectedIntervalRef {
  readonly localDate: string;
  readonly selectionKey: string;
  readonly continuationGroupId: string;
}

export interface WeekScrollPosition {
  readonly top: number;
  readonly left: number;
}

export interface WeekTimelineGridProps {
  readonly inspectorHost?: HTMLElement | null;
  readonly deviceId: string;
  readonly slicedWeek: WeeklyTimelineSliceResult;
  readonly viewBasis: TimelineViewBasis;
  readonly selectedDate: string;
  readonly selectedInterval: SelectedIntervalRef | null;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly unclippedEditedSpans: readonly EditedTimelineSpanV1[];
  readonly projects?: readonly ProjectV1[];
  readonly categories?: readonly CategoryV1[];
  readonly organizationFilter?: TimelineOrganizationFilter;
  readonly missingWindowWatcher: boolean;
  readonly savedScrollPositionRef: { readonly current: WeekScrollPosition | null };
  readonly onScrollPositionChange: (position: WeekScrollPosition) => void;
  readonly onSelectDate: (isoDate: string) => void;
  readonly onSelectInterval: (selection: SelectedIntervalRef) => void;
  readonly onOpenInDay: (isoDate: string, selection: SelectedIntervalRef | null) => void;
  readonly onCommitWeekGesture?: (
    target: WeekGestureTarget,
    preview: WeeklyGesturePreview,
  ) => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
}

type WeekGestureController = ReturnType<typeof useWeekTimelineGesture>;

const STANDARD_DAY_MS = 24 * 60 * 60_000;
const MOVE_NUDGE_MS = 15 * 60_000;
const EDGE_NUDGE_MS = DEFAULT_GESTURE_SNAP_MS;

const WEEK_QUICK_NUDGES: readonly {
  readonly key: string;
  readonly kind: TimelineGestureKind;
  readonly dayDelta?: number;
  readonly timeDeltaMs?: number;
  readonly text: string;
  readonly ariaLabel: (label: string) => string;
}[] = [
  {
    key: "prev-day",
    kind: "move",
    dayDelta: -1,
    text: "Prev day (−1d)",
    ariaLabel: (label) => `Move ${label} one day earlier`,
  },
  {
    key: "next-day",
    kind: "move",
    dayDelta: 1,
    text: "Next day (+1d)",
    ariaLabel: (label) => `Move ${label} one day later`,
  },
  {
    key: "move-earlier",
    kind: "move",
    timeDeltaMs: -MOVE_NUDGE_MS,
    text: "Move −15m",
    ariaLabel: (label) => `Move ${label} 15 minutes earlier`,
  },
  {
    key: "move-later",
    kind: "move",
    timeDeltaMs: MOVE_NUDGE_MS,
    text: "Move +15m",
    ariaLabel: (label) => `Move ${label} 15 minutes later`,
  },
  {
    key: "start-earlier",
    kind: "resize-start",
    timeDeltaMs: -EDGE_NUDGE_MS,
    text: "Start −5m",
    ariaLabel: (label) => `Resize start of ${label} 5 minutes earlier`,
  },
  {
    key: "start-later",
    kind: "resize-start",
    timeDeltaMs: EDGE_NUDGE_MS,
    text: "Start +5m",
    ariaLabel: (label) => `Resize start of ${label} 5 minutes later`,
  },
  {
    key: "end-earlier",
    kind: "resize-end",
    timeDeltaMs: -EDGE_NUDGE_MS,
    text: "End −5m",
    ariaLabel: (label) => `Resize end of ${label} 5 minutes earlier`,
  },
  {
    key: "end-later",
    kind: "resize-end",
    timeDeltaMs: EDGE_NUDGE_MS,
    text: "End +5m",
    ariaLabel: (label) => `Resize end of ${label} 5 minutes later`,
  },
];

function getBlockPrimaryLabel(span: EditedTimelineSpan): string {
  switch (span.kind) {
    case "manual-entry":
      return span.label;
    case "active":
      return span.site ?? span.app;
    case "hidden":
      if (span.reason === "moved") {
        return "Moved";
      }
      if (span.reason === "resized") {
        return "Resized";
      }
      return "Hidden";
    case "idle":
      return "Idle";
    case "unknown":
      return "Unknown";
  }
}

function getBlockKindBadge(span: EditedTimelineSpanV1): string {
  switch (span.kind) {
    case "manual-entry":
      return span.entryKind === "correction" ? "Correction" : "Manual";
    case "active":
      return "Active";
    case "hidden":
      return "Hidden";
    case "idle":
      return "Idle";
    case "unknown":
      return span.reason === "missing-window-data" ? "No window data" : "No idle status";
  }
}

function formatWeekGestureKindLabel(kind: TimelineGestureKind): string {
  if (kind === "resize-start") {
    return "Resizing start";
  }
  if (kind === "resize-end") {
    return "Resizing end";
  }
  return "Moving";
}

function getColumnHeaderParts(
  day: WeeklyDaySlice,
  reportingTimeZone: string,
): { readonly shortLabel: string; readonly dstBadge: string | null } {
  const shortLabel = formatShortLocalDateLabel(day.localDate, reportingTimeZone);
  if (day.range.durationMs !== STANDARD_DAY_MS) {
    return { shortLabel, dstBadge: `${formatDurationMs(day.range.durationMs)} DST` };
  }
  return { shortLabel, dstBadge: null };
}

function buildWeekGestureTarget(
  span: EditedTimelineSpan,
  continuationGroupId: string,
  localDate: string,
  blockKey: string,
  entries: ReadonlyMap<string, SavedTimelineEntryV1>,
  captures: ReadonlyMap<string, EditedTimelineSpanV1>,
): WeekGestureTarget | null {
  if (span.kind === "manual-entry") {
    const savedEntry = entries.get(span.entryId);
    if (savedEntry === undefined) {
      return null;
    }
    return {
      targetKind: "saved-entry",
      blockKey,
      continuationGroupId,
      originLocalDate: localDate,
      entry: savedEntry,
      label: savedEntry.label,
      originalStart: savedEntry.start,
      originalEnd: savedEntry.end,
    };
  }
  if (span.kind === "active") {
    const unclipped = captures.get(continuationGroupId);
    const fullSpan = unclipped !== undefined && unclipped.kind === "active" ? unclipped : span;
    return {
      targetKind: "captured-active",
      blockKey,
      continuationGroupId,
      originLocalDate: localDate,
      app: fullSpan.app,
      label: fullSpan.site ?? fullSpan.app,
      originalStart: fullSpan.start,
      originalEnd: fullSpan.end,
      projectId: fullSpan.projectId ?? null,
      categoryId: fullSpan.categoryId ?? null,
      sourceAnchors: toMinimalSourceAnchors(fullSpan.sources),
    };
  }
  return null;
}

function handleWeekBlockKeyDown(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  target: WeekGestureTarget,
  gesture: WeekGestureController,
): void {
  if (
    event.key === "Enter" &&
    gesture.activeGesture?.inputMode === "keyboard" &&
    gesture.activeGesture.target.blockKey === target.blockKey
  ) {
    event.preventDefault();
    gesture.commitKeyboardGesture();
    return;
  }
  if (!event.altKey) {
    return;
  }
  const stepMs = event.shiftKey ? MOVE_NUDGE_MS : EDGE_NUDGE_MS;
  const code = event.code;
  const key = event.key;
  if (code === "ArrowLeft" || key === "ArrowLeft") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", { dayDelta: -1 });
  } else if (code === "ArrowRight" || key === "ArrowRight") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", { dayDelta: 1 });
  } else if (code === "ArrowUp" || key === "ArrowUp") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", { timeDeltaMs: -stepMs });
  } else if (code === "ArrowDown" || key === "ArrowDown") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "move", { timeDeltaMs: stepMs });
  } else if (code === "BracketLeft" || key === "[" || key === "{") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-start", { timeDeltaMs: -stepMs });
  } else if (code === "BracketRight" || key === "]" || key === "}") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-start", { timeDeltaMs: stepMs });
  } else if (code === "Minus" || key === "-" || key === "_") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-end", { timeDeltaMs: -stepMs });
  } else if (code === "Equal" || key === "=" || key === "+") {
    event.preventDefault();
    gesture.nudgeByKeyboard(target, "resize-end", { timeDeltaMs: stepMs });
  }
}

function WeekGestureGhostPreview({
  activeGesture,
  reportingTimeZone,
  onApply,
  onCancel,
}: {
  readonly activeGesture: ActiveWeekGesture;
  readonly reportingTimeZone: string;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}) {
  const { inputMode, dockEdge, target, preview } = activeGesture;
  const origStartDate = getZonedDateTimeParts(
    Date.parse(preview.originalStart),
    reportingTimeZone,
  ).isoDate;
  const hasConflict = preview.conflicts.length > 0;
  const hasDstWarning = preview.dstStatus.kind !== "valid";
  const isErrorTone = hasConflict || preview.dstStatus.kind === "nonexistent";
  const snapLabel = preview.snapMs === FINE_GESTURE_SNAP_MS ? "1m snap" : "5m snap";

  const origStart = formatLocalDateTimePreview(
    preview.originalStart,
    reportingTimeZone,
    origStartDate,
  );
  const origEnd = formatLocalDateTimePreview(
    preview.originalEnd,
    reportingTimeZone,
    origStartDate,
  );
  const origDatePrefix = formatShortLocalDateLabel(origStartDate, reportingTimeZone);

  let destSummary: string;
  if (preview.dstStatus.kind === "nonexistent") {
    const startPrefix = formatShortLocalDateLabel(preview.dstStatus.localDate, reportingTimeZone);
    const endPart =
      preview.dstStatus.endLocalDate !== preview.dstStatus.localDate
        ? `${formatShortLocalDateLabel(preview.dstStatus.endLocalDate, reportingTimeZone)} ${preview.dstStatus.endLocalTime}`
        : preview.dstStatus.endLocalTime;
    destSummary = `${startPrefix} ${preview.dstStatus.localTime} – ${endPart}`;
  } else {
    const nextStartDate = getZonedDateTimeParts(
      Date.parse(preview.nextStart),
      reportingTimeZone,
    ).isoDate;
    const nextStartFormatted = formatLocalDateTimePreview(
      preview.nextStart,
      reportingTimeZone,
      nextStartDate,
    );
    const nextEndFormatted = formatLocalDateTimePreview(
      preview.nextEnd,
      reportingTimeZone,
      nextStartDate,
    );
    const destPrefix =
      nextStartDate !== origStartDate
        ? `${formatShortLocalDateLabel(nextStartDate, reportingTimeZone)} `
        : "";
    destSummary = `${destPrefix}${nextStartFormatted} – ${nextEndFormatted}`;
  }

  let applyLabel = "Apply timing";
  if (preview.dstStatus.kind === "nonexistent") {
    applyLabel = "Adjust time in editor";
  } else if (preview.dstStatus.kind === "ambiguous") {
    applyLabel = "Choose DST occurrence";
  } else if (hasConflict) {
    applyLabel = "Resolve conflict";
  }

  let pointerHint = "Release to save · Hold Shift for 1m snap · Press Escape to cancel";
  if (preview.dstStatus.kind === "nonexistent") {
    pointerHint = "Release to pick a valid time in editor · Press Escape to cancel";
  } else if (preview.dstStatus.kind === "ambiguous") {
    pointerHint = "Release to choose earlier or later DST hour · Press Escape to cancel";
  } else if (hasConflict) {
    pointerHint = "Release to resolve conflict · Press Escape to cancel";
  }

  return (
    <div
      className={styles.gestureGhostDock}
      data-input-mode={inputMode}
      data-dock-edge={dockEdge}
    >
      <div
        className={styles.gestureGhost}
        role="status"
        aria-live={inputMode === "keyboard" ? "polite" : "off"}
        data-testid="week-gesture-ghost"
        data-gesture-kind={preview.kind}
        data-has-conflict={isErrorTone}
        data-dst-status={preview.dstStatus.kind}
      >
        <div className={styles.gestureGhostHeader}>
          <span className={styles.manualPill}>{formatWeekGestureKindLabel(preview.kind)}</span>
          <strong className={styles.cardTitle}>{target.label}</strong>
          <span className={styles.cardPill}>{snapLabel}</span>
          <span className={styles.durationBadge} data-testid="week-gesture-duration">
            {formatExactDurationMs(preview.durationMs)}
          </span>
        </div>

        <p className={styles.gestureGhostTimes} data-testid="week-gesture-times">
          <span>
            {origDatePrefix} {origStart} – {origEnd}
          </span>
          <span aria-hidden="true"> → </span>
          <strong>{destSummary}</strong>
        </p>

        {preview.affectedDates.length > 0 && (
          <ul
            className={styles.weekAffectedDatesList}
            data-testid="week-gesture-affected-dates"
            aria-label="Affected dates preview"
          >
            {preview.affectedDates.map((item) => {
              const shortLabel = formatShortLocalDateLabel(item.localDate, reportingTimeZone);
              if (item.role === "origin-cleared") {
                return (
                  <li key={item.localDate}>
                    <strong>{shortLabel}:</strong> cleared (underlying observed restored)
                  </li>
                );
              }
              return (
                <li key={item.localDate}>
                  <strong>{shortLabel}:</strong>{" "}
                  {item.startLabel !== null && item.endLabel !== null
                    ? `${item.startLabel} – ${item.endLabel} (${formatExactDurationMs(item.durationMs)})`
                    : `${formatExactDurationMs(item.durationMs)} (invalid DST time)`}
                </li>
              );
            })}
          </ul>
        )}

        {hasDstWarning && (
          <p
            className={styles.weekDstAlert}
            data-dst-status={preview.dstStatus.kind}
            data-testid="week-gesture-dst-warning"
          >
            {preview.dstStatus.message}
          </p>
        )}

        {hasConflict && (
          <div className={styles.gestureGhostConflicts} data-testid="week-gesture-conflicts">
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
                  {formatLocalDateTimePreview(conflict.start, reportingTimeZone, origStartDate)} –{" "}
                  {formatLocalDateTimePreview(conflict.end, reportingTimeZone, origStartDate)})
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={styles.gestureGhostFooter}>
          {inputMode === "pointer" ? (
            <span className={styles.cardMetaText}>{pointerHint}</span>
          ) : (
            <div className={styles.editorActions}>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={!preview.changed}
                onClick={onApply}
              >
                {applyLabel}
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

function WeekSelectionInspector({
  placement,
  dayRangeEndIso,
  reportingTimeZone,
  savedEntries,
  projects,
  categories,
  projectById,
  categoryById,
  editHandlers,
  gestureTarget,
  gesture,
  onOpenInDay,
}: {
  readonly placement: WeeklyGridPlacement;
  readonly dayRangeEndIso: string;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly projectById: ReadonlyMap<string, ProjectV1>;
  readonly categoryById: ReadonlyMap<string, CategoryV1>;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly gestureTarget: WeekGestureTarget | null;
  readonly gesture: WeekGestureController;
  readonly onOpenInDay: () => void;
}) {
  const { sliced, localDate } = placement;
  const span = sliced.span as EditedTimelineSpanV1;
  const [detailsOpen, setDetailsOpen] = useState(false);

  const label = getBlockPrimaryLabel(span);
  const badge = getBlockKindBadge(span);
  const dateLabel = formatShortLocalDateLabel(localDate, reportingTimeZone);
  const startTime = formatLocalDateTimePreview(span.start, reportingTimeZone, localDate, {milliseconds:span.durationMs<1000});
  const endTime = formatLocalDateTimePreview(span.end, reportingTimeZone, localDate, {
    milliseconds:span.durationMs<1000, isRangeEnd: true,
    rangeEndIso: dayRangeEndIso,
  });
  const exactDuration = formatExactDurationMs(span.durationMs);

  const savedEntry =
    span.kind === "manual-entry"
      ? savedEntries.find((entry) => entry.id === span.entryId)
      : undefined;
  const canSplit = savedEntry !== undefined && canSplitSavedEntry(savedEntry);
  const canMerge =
    savedEntry !== undefined && canMergeSavedEntry(savedEntry, savedEntries);

  const org = getSpanOrganization(span);
  const assignedProject = org.projectId !== null ? projectById.get(org.projectId) : undefined;
  const assignedCategory = org.categoryId !== null ? categoryById.get(org.categoryId) : undefined;
  const hasManualOverride =
    span.kind === "active" && (org.projectSource === "manual" || org.categorySource === "manual");
  const capturedOverrideTarget =
    span.kind === "active"
      ? {
          startIso:
            gestureTarget?.targetKind === "captured-active"
              ? gestureTarget.originalStart
              : span.start,
          endIso:
            gestureTarget?.targetKind === "captured-active" ? gestureTarget.originalEnd : span.end,
          sourceAnchors:
            gestureTarget?.targetKind === "captured-active"
              ? gestureTarget.sourceAnchors
              : toMinimalSourceAnchors(span.sources),
        }
      : null;

  const hasPrivateSources =
    (span.kind === "active" || span.kind === "unknown") && span.sources.length > 0;
  const hasPrivateNote = span.kind === "manual-entry" && span.note.trim().length > 0;

  let overnightSummary: string | null = null;
  if (sliced.isOvernightContinuation) {
    if (span.kind === "manual-entry" || span.kind === "hidden") {
      const fullStart = formatLocalDateTimePreview(
        span.originalStart,
        reportingTimeZone,
        localDate,
      );
      const fullEnd = formatLocalDateTimePreview(span.originalEnd, reportingTimeZone, localDate, {
        isRangeEnd: true,
        rangeEndIso: dayRangeEndIso,
      });
      overnightSummary = `Continuous overnight interval (${fullStart} – ${fullEnd}). Both day columns belong to one entry.`;
    } else if (span.continuesBefore && span.continuesAfter) {
      overnightSummary = "Continuous overnight activity spanning both previous and next day.";
    } else if (span.continuesBefore) {
      overnightSummary = "Continuation from previous day across midnight.";
    } else {
      overnightSummary = "Continues past midnight into the next day.";
    }
  }

  return (
    <section
      className={styles.weekInspector}
      aria-label="Selected interval details"
      data-testid="week-selection-inspector"
    >
      <div className={styles.weekInspectorHeader}>
        <div className={styles.cardHeadingRow}>
          {span.kind === "active" && (
            <ToolIcon
              label={label}
              kind={span.site !== undefined ? "site" : "app"}
              size="compact"
            />
          )}
          <strong className={styles.cardTitle}>{label}</strong>
          <span className={span.kind === "manual-entry" ? styles.manualPill : styles.cardPill}>
            {badge}
          </span>
          {span.kind === "active" && span.site !== undefined && (
            <span className={styles.cardMetaText}>via {span.app}</span>
          )}
          <OrganizationTagBadges
            project={assignedProject}
            category={assignedCategory}
            showOverrideBadge={hasManualOverride}
          />
          <span className={styles.cardMetaText}>
            {dateLabel} · {startTime} – {endTime}
          </span>
        </div>
        <span className={styles.durationBadge}>{exactDuration}</span>
      </div>

      <div className={styles.cardActionRow}>
        {editHandlers && savedEntry && (
            <button
              type="button"
              className={styles.primaryButton}
              data-week-edit="true" aria-haspopup="dialog"
              disabled={editHandlers.isMutating}
              onClick={(event) =>
                editHandlers.onEditEntry(event.currentTarget, savedEntry, { hideNoteUntilRevealed: !detailsOpen })
              }
            >
              <DayReviewIcon name="manual" />
              Edit
            </button>
        )}
        {editHandlers && span.kind === "active" && (
            <button
              type="button"
              className={styles.primaryButton}
              data-week-edit="true" aria-haspopup="dialog"
              disabled={editHandlers.isMutating}
              onClick={(event) =>
                editHandlers.onCorrectCaptured(event.currentTarget, {
                  originLabel: `Captured ${label} (${dateLabel} ${startTime} – ${endTime})`,
                  suggestedLabel: label,
                  anchorStart: capturedOverrideTarget?.startIso ?? span.start,
                  anchorEnd: capturedOverrideTarget?.endIso ?? span.end,
                  projectId: org.projectId,
                  categoryId: org.categoryId,
                  sourceAnchors:
                    capturedOverrideTarget?.sourceAnchors ?? toMinimalSourceAnchors(span.sources),
                })
              }
            >
              <DayReviewIcon name="manual" />
              Edit
            </button>
        )}
        <button type="button" className={styles.cardActionButton} onClick={onOpenInDay}>
          Open in Day view
        </button>
      </div>

      {overnightSummary !== null && (
        <p className={styles.cardContinuation} data-testid="week-inspector-continuation">
          {overnightSummary}
        </p>
      )}

      {editHandlers !== undefined && span.kind === "manual-entry" && savedEntry !== undefined && (
        <OrganizationAssignmentControls
          itemLabel={label}
          projectId={org.projectId}
          categoryId={org.categoryId}
          projectSource={org.projectSource}
          categorySource={org.categorySource}
          isCapturedSpan={false}
          projects={projects}
          categories={categories}
          disabled={editHandlers.isMutating}
          onChangeProject={(nextProjectId) =>
            editHandlers.onUpdateEntryOrganization(savedEntry.id, { projectId: nextProjectId })
          }
          onChangeCategory={(nextCategoryId) =>
            editHandlers.onUpdateEntryOrganization(savedEntry.id, { categoryId: nextCategoryId })
          }
        />
      )}

      {editHandlers !== undefined && span.kind === "active" && capturedOverrideTarget !== null && (
        <OrganizationAssignmentControls
          itemLabel={`${label} (${dateLabel} ${startTime} – ${endTime})`}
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
              ...capturedOverrideTarget,
              project: { mode: "manual", value: nextProjectId },
            })
          }
          onChangeCategory={(nextCategoryId) =>
            editHandlers.onSetSpanFieldOverride({
              ...capturedOverrideTarget,
              category: { mode: "manual", value: nextCategoryId },
            })
          }
          onResetToAutomatic={() =>
            editHandlers.onSetSpanFieldOverride({
              ...capturedOverrideTarget,
              project: { mode: "automatic" },
              category: { mode: "automatic" },
            })
          }
        />
      )}

      {span.kind === "active" && (
        <AssignmentExplanationDetails explanation={span.assignmentExplanation} />
      )}

      {gestureTarget !== null && editHandlers !== undefined && (
        <div
          className={styles.nudgeRow}
          role="group"
          aria-label={`Cross-date move and resize controls for ${label}`}
        >
          <span className={styles.nudgeLabel}>Reschedule</span>
          {WEEK_QUICK_NUDGES.map((action) => (
            <button
              key={action.key}
              type="button"
              className={styles.nudgeButton}
              aria-label={action.ariaLabel(label)}
              disabled={editHandlers.isMutating}
              onClick={() =>
                gesture.nudgeByKeyboard(gestureTarget, action.kind, {
                  ...(action.dayDelta !== undefined ? { dayDelta: action.dayDelta } : {}),
                  ...(action.timeDeltaMs !== undefined ? { timeDeltaMs: action.timeDeltaMs } : {}),
                })
              }
            >
              {action.text}
            </button>
          ))}
        </div>
      )}

      {(span.kind === "active" || span.kind === "unknown" || span.kind === "idle") && (
        <WatcherDetails start={span.start} end={span.end} zone={reportingTimeZone} />
      )}
      {(hasPrivateSources || hasPrivateNote) && (
        <div className={styles.weekInspectorPrivacy}>
          <button
            type="button"
            className={styles.cardActionButton}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <DayReviewIcon name={detailsOpen ? "up" : "down"} />
            {hasPrivateNote
              ? detailsOpen
                ? "Hide saved note"
                : "Show saved note"
              : detailsOpen
                ? "Hide window details"
                : `Show window details (${String(span.kind === "active" || span.kind === "unknown" ? span.sources.length : 0)})`}
          </button>
          {detailsOpen && span.kind === "manual-entry" && (
            <p className={styles.entryNoteText}>{span.note}</p>
          )}
          {detailsOpen && (span.kind === "active" || span.kind === "unknown") && (
            <ol className={styles.sourceList} aria-label="Captured window details">
              {span.sources.map((source) => (
                <li key={`${source.eventId}:${source.start}`} className={styles.sourceItem}>
                  <div className={styles.sourceHeader}>
                    <span className={styles.sourceTime}>
                      {formatExactLocalTimeInTimeZone(source.start, reportingTimeZone, { milliseconds: source.durationMs < 1000 })} –{" "}
                      {formatExactLocalTimeInTimeZone(source.end, reportingTimeZone, {
                        milliseconds: source.durationMs < 1000,
                        isRangeEnd: true,
                        rangeEndIso: dayRangeEndIso,
                      })}
                    </span>
                    <span className={styles.sourceDuration}>
                      {formatDurationMs(source.durationMs)}
                    </span>
                  </div>
                  <p className={styles.sourceTitle}>
                    {source.title.length > 0 ? source.title : "(Untitled window)"}
                  </p>
                  {source.url !== undefined && (
                    <p className={styles.sourceUrl} data-testid="source-sanitized-url">
                      {source.url}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div className={styles.cardActionRow} role="group" aria-label={`Actions for ${label}`}>
        {editHandlers !== undefined && span.kind === "manual-entry" && savedEntry !== undefined && (
          <>
            {canSplit && (
              <button
                type="button"
                className={styles.cardActionButton}
                disabled={editHandlers.isMutating}
                onClick={(event) =>
                  editHandlers.onSplitEntry(event.currentTarget, savedEntry, { hideNoteUntilRevealed: !detailsOpen })
                }
              >
                <DayReviewIcon name="split" />
                Split
              </button>
            )}
            {canMerge && (
              <button
                type="button"
                className={styles.cardActionButton}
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
              disabled={editHandlers.isMutating}
              onClick={() => editHandlers.onDeleteEntry(savedEntry.id)}
            >
              <DayReviewIcon name="trash" />
              Delete
            </button>
          </>
        )}

        {editHandlers !== undefined && span.kind === "active" && (
          <>
            <button
              type="button"
              className={styles.cardActionButton}
              disabled={editHandlers.isMutating}
              onClick={(event) =>
                editHandlers.onCreateFromSpan(event.currentTarget, {
                  originLabel: `From captured ${label} (${dateLabel} ${startTime} – ${endTime})`,
                  suggestedLabel: label,
                  startIso: span.start,
                  endIso: span.end,
                })
              }
            >
              <DayReviewIcon name="plus" />
              Create entry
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
          </>
        )}

        {editHandlers !== undefined && span.kind === "hidden" && (
          <>
            <button
              type="button"
              className={styles.cardActionButton}
              disabled={editHandlers.isMutating}
              onClick={() => editHandlers.onRestoreSpan({ hiddenSpanId: span.hiddenSpanId })}
            >
              <DayReviewIcon name="restore" />
              Restore
            </button>
            <button
              type="button"
              className={styles.cardActionButton}
              disabled={editHandlers.isMutating}
              onClick={(event) =>
                editHandlers.onCreateFromSpan(event.currentTarget, {
                  originLabel: `From hidden gap (${dateLabel} ${startTime} – ${endTime})`,
                  suggestedLabel: "",
                  startIso: span.start,
                  endIso: span.end,
                })
              }
            >
              <DayReviewIcon name="plus" />
              Add entry
            </button>
          </>
        )}

        {editHandlers !== undefined && (span.kind === "idle" || (span.kind === "unknown" && span.durationMs >= 1000)) && (
          <button
            type="button"
            className={styles.cardActionButton}
            disabled={editHandlers.isMutating}
            onClick={(event) =>
              editHandlers.onCreateFromSpan(event.currentTarget, {
                originLabel: `From ${span.kind} interval (${dateLabel} ${startTime} – ${endTime})`,
                suggestedLabel: span.kind === "unknown" ? (span.sources[0]?.app ?? "") : "",
                startIso: span.start,
                endIso: span.end,
              })
            }
          >
            <DayReviewIcon name="plus" />
            Add entry
          </button>
        )}
      </div>
    </section>
  );
}

export function WeekTimelineGrid({
  deviceId,
  slicedWeek,
  viewBasis,
  selectedDate,
  selectedInterval,
  reportingTimeZone,
  savedEntries,
  unclippedEditedSpans,
  projects = [],
  categories = [],
  organizationFilter = EMPTY_ORGANIZATION_FILTER,
  missingWindowWatcher,
  inspectorHost,
  savedScrollPositionRef,
  onScrollPositionChange,
  onSelectDate,
  onSelectInterval,
  onOpenInDay,
  onCommitWeekGesture,
  editHandlers,
}: WeekTimelineGridProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const selectedButtonRef = useRef<HTMLButtonElement>(null);
  const projectById = useMemo(() => new Map(projects.map((item) => [item.id, item])), [projects]);
  const categoryById = useMemo(
    () => new Map(categories.map((item) => [item.id, item])),
    [categories],
  );
  const restoredForKeyRef = useRef<string>("");

  const grid = useMemo(
    () => buildWeeklyTimeGrid(slicedWeek.days, viewBasis, reportingTimeZone),
    [slicedWeek.days, viewBasis, reportingTimeZone],
  );

  const editable = editHandlers !== undefined;
  const blocks = useMemo(() => {
    // A single capture can produce two placements at midnight. Both gestures
    // must use the original capture while their labels show the daily slice.
    const entries = new Map(savedEntries.map((entry) => [entry.id, entry]));
    const captures = new Map(unclippedEditedSpans
      .filter((span) => span.kind === "active")
      .map((span) => [getTimelineSpanContinuationGroupId(span), span]));
    return new Map(slicedWeek.days.flatMap((day) => {
      const shortDate = formatShortLocalDateLabel(day.localDate, reportingTimeZone);
      return (grid.placementsByDate[day.localDate] ?? []).map((placement) => {
        const { span, selectionKey, continuationGroupId } = placement.sliced;
        const blockKey = `${day.localDate}:${selectionKey}`;
        return [placement, {
          blockKey,
          shortDate,
          label: getBlockPrimaryLabel(span),
          durationLabel: formatDurationMs(span.durationMs),
          startTime: formatLocalDateTimePreview(span.start, reportingTimeZone, day.localDate, {
            milliseconds: span.durationMs < 1000,
          }),
          endTime: formatLocalDateTimePreview(span.end, reportingTimeZone, day.localDate, {
            milliseconds: span.durationMs < 1000, isRangeEnd: true, rangeEndIso: day.range.end,
          }),
          gestureTarget: editable
            ? buildWeekGestureTarget(span, continuationGroupId, day.localDate, blockKey, entries, captures)
            : null,
        }] as const;
      });
    }));
  }, [editable, grid, reportingTimeZone, savedEntries, slicedWeek.days, unclippedEditedSpans]);

  const selectBlock = useTimelineCallback((selection: SelectedIntervalRef) => {
    onSelectDate(selection.localDate);
    onSelectInterval(selection);
  });
  const commit = useTimelineCallback(onCommitWeekGesture);
  const gesture = useWeekTimelineGesture({
    deviceId,
    reportingTimeZone,
    weekDates: slicedWeek.week.dates,
    savedEntries,
    disabled: editHandlers === undefined || editHandlers.isMutating || onCommitWeekGesture === undefined,
    viewportRef,
    onCommit: commit,
  });

  const activeGesture = gesture.activeGesture;
  const conflictingEntryIds = useMemo(
    () =>
      new Set(
        activeGesture !== null
          ? activeGesture.preview.conflicts.map((conflict) => conflict.entryId)
          : [],
      ),
    [activeGesture],
  );

  const selectedPlacement = useMemo<WeeklyGridPlacement | null>(() => {
    if (selectedInterval === null) {
      return null;
    }
    const dayPlacements = grid.placementsByDate[selectedInterval.localDate] ?? [];
    const exact = dayPlacements.find(
      (placement) => placement.sliced.selectionKey === selectedInterval.selectionKey,
    );
    if (exact !== undefined) {
      return exact;
    }
    const byGroup = dayPlacements.find(
      (placement) =>
        placement.sliced.continuationGroupId === selectedInterval.continuationGroupId,
    );
    if (byGroup !== undefined) {
      return byGroup;
    }
    for (const day of slicedWeek.days) {
      const match = (grid.placementsByDate[day.localDate] ?? []).find(
        (placement) =>
          placement.sliced.selectionKey === selectedInterval.selectionKey ||
          placement.sliced.continuationGroupId === selectedInterval.continuationGroupId,
      );
      if (match !== undefined) {
        return match;
      }
    }
    return null;
  }, [grid.placementsByDate, selectedInterval, slicedWeek.days]);

  const restoreKey = `${slicedWeek.week.weekStartDate}:${selectedInterval?.localDate ?? ""}:${selectedInterval?.selectionKey ?? ""}`;

  useLayoutEffect(() => {
    const container = viewportRef.current;
    if (container === null) {
      return;
    }
    if (restoredForKeyRef.current === restoreKey) {
      return;
    }
    restoredForKeyRef.current = restoreKey;

    const savedScrollPosition = savedScrollPositionRef.current;
    if (savedScrollPosition !== null) {
      container.scrollTop = savedScrollPosition.top;
      container.scrollLeft = savedScrollPosition.left;
      return;
    }

    const button = selectedButtonRef.current;
    if (button !== null && typeof button.scrollIntoView === "function") {
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [restoreKey, savedScrollPositionRef]);

  const handleViewportFocus = (event: ReactFocusEvent<HTMLDivElement>): void => {
    if (
      event.target instanceof HTMLElement &&
      event.target.matches("button:focus-visible") &&
      typeof event.target.scrollIntoView === "function"
    ) {
      event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };

  const totalGridRows = Math.max(grid.slots.length + 1, 2);
  const selectedDayRangeEnd =
    selectedPlacement !== null
      ? (slicedWeek.days.find((d) => d.localDate === selectedPlacement.localDate)?.range.end ??
        slicedWeek.week.end)
      : slicedWeek.week.end;

  const inspectorGestureTarget = selectedPlacement ? blocks.get(selectedPlacement)?.gestureTarget ?? null : null;

  const activeContinuationGroupId =
    selectedPlacement?.sliced.continuationGroupId ??
    selectedInterval?.continuationGroupId ??
    null;

  const hourStops = useMemo(() => grid.slots.flatMap((slot, index) => {
    const previous = grid.slots[index - 1];
    if (slot.hour >= 24 || (previous?.hour === slot.hour && previous.dstPass === slot.dstPass)) {
      return [];
    }
    return [{ index, label: slot.label }];
  }), [grid.slots]);

  const inspector = selectedPlacement !== null && (
    <WeekSelectionInspector
      key={`${selectedPlacement.localDate}:${selectedPlacement.sliced.selectionKey}`}
      placement={selectedPlacement}
      dayRangeEndIso={selectedDayRangeEnd}
      reportingTimeZone={reportingTimeZone}
      savedEntries={savedEntries}
      projects={projects}
      categories={categories}
      projectById={projectById}
      categoryById={categoryById}
      editHandlers={editHandlers}
      gestureTarget={inspectorGestureTarget}
      gesture={gesture}
      onOpenInDay={() =>
        onOpenInDay(selectedPlacement.localDate, {
          localDate: selectedPlacement.localDate,
          selectionKey: selectedPlacement.sliced.selectionKey,
          continuationGroupId: selectedPlacement.sliced.continuationGroupId,
        })
      }
    />
  );

  return (
    <div className={styles.weekContainer}>
      {grid.hasRepeatedDstHour && (
        <div className={styles.noticeBanner} role="status" data-testid="week-dst-notice">
          <DayReviewIcon name="info" />
          <span>
            This week includes a daylight-saving fall-back transition. Repeated local hours are
            labeled <strong>(earlier)</strong> and <strong>(later)</strong> on separate time slots.
          </span>
        </div>
      )}

      <div
        ref={viewportRef}
        className={styles.weekViewport}
        role="region"
        aria-label="Week timeline"
        data-testid="week-timeline-viewport"
        data-has-repeated-dst={grid.hasRepeatedDstHour}
        onScroll={(event) => {
          onScrollPositionChange({
            top: event.currentTarget.scrollTop,
            left: event.currentTarget.scrollLeft,
          });
          gesture.handleViewportScroll();
        }}
        onFocus={handleViewportFocus}
      >
        <div
          className={styles.weekGrid}
          data-testid="week-timeline-grid"
          data-has-repeated-dst={grid.hasRepeatedDstHour}
        >
          <div className={styles.weekJump}>
            <select
              aria-label="Jump to time in week"
              value=""
              disabled={hourStops.length === 0}
              onChange={(event) => {
                const index = Number(event.target.value);
                const viewport = viewportRef.current;
                const target = viewport?.querySelectorAll<HTMLElement>("[data-week-slot-ms]")[index];
                const header = viewport?.querySelector<HTMLElement>("[data-week-col-date]");
                if (target && viewport && header) {
                  viewport.scrollTop += target.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
                }
              }}
            >
              <option value="" disabled>Jump</option>
              {hourStops.map((stop) => <option key={stop.index} value={stop.index}>{stop.label}</option>)}
            </select>
          </div>
          {slicedWeek.days.map((day, index) => {
            const { shortLabel, dstBadge } = getColumnHeaderParts(day, reportingTimeZone);
            const activeMs =
              viewBasis === "edited" ? day.editedTotals.activeMs : day.observedTotals.activeMs;
            const isSelectedDay = day.localDate === selectedDate;
            const isDropTarget =
              activeGesture !== null &&
              activeGesture.preview.changed &&
              activeGesture.preview.affectedDates.some(
                (item) => item.localDate === day.localDate && item.role === "destination",
              );

            return (
              <button
                key={day.localDate}
                type="button"
                className={styles.weekColumnHeader}
                style={{ gridColumn: index + 2 }}
                data-week-col-date={day.localDate}
                data-drop-target={isDropTarget}
                aria-pressed={isSelectedDay}
                aria-label={`${shortLabel}, ${formatDurationMs(activeMs)} active${dstBadge !== null ? `, ${dstBadge}` : ""}`}
                data-testid={`week-col-header-${day.localDate}`}
                onClick={() => onSelectDate(day.localDate)}
              >
                <span className={styles.weekHeaderDate}>{shortLabel}</span>
                <span className={styles.dayActivity} aria-hidden="true">
                  <span style={{ width: `${100 * activeMs / day.range.durationMs}%` }} />
                </span>
                <span className={styles.weekHeaderMeta}>
                  <span data-testid={`week-col-total-${day.localDate}`}>
                    {formatDurationMs(activeMs)}
                  </span>
                  {dstBadge !== null && <span className={styles.weekDstBadge}>{dstBadge}</span>}
                </span>
              </button>
            );
          })}

          {grid.slots.length === 0 ? (
            <div
              className={styles.weekRulerTick}
              style={{ gridRow: 2 }}
              aria-hidden="true"
              data-testid="week-time-ruler"
            >
              00:00
            </div>
          ) : (
            grid.slots.map((slot, index) => (
              <div
                key={slot.key}
                className={styles.weekRulerTick}
                style={{ gridRow: index + 2 }}
                aria-hidden="true"
                data-week-slot-ms={String(
                  (slot.hour * 3600 + slot.minute * 60 + slot.second) * 1000,
                )}
                data-week-slot-pass={String(slot.dstPass)}
                data-testid={index === 0 ? "week-time-ruler" : undefined}
              >
                {slot.showTickLabel ? slot.label : ""}
              </div>
            ))
          )}

          {slicedWeek.days.map((day, columnIndex) => {
            const placements = grid.placementsByDate[day.localDate] ?? [];

            if (placements.length === 0) {
              return (
                <div
                  key={`empty:${day.localDate}`}
                  className={styles.weekEmptyColumn}
                  style={{
                    gridColumn: columnIndex + 2,
                    gridRow: `2 / ${String(totalGridRows + 1)}`,
                  }}
                  data-testid={`week-empty-col-${day.localDate}`}
                >
                  <span className={styles.cardMetaText}>
                    {missingWindowWatcher ? "Window watcher missing" : "No activity"}
                  </span>
                  {editHandlers !== undefined && (
                    <button
                      type="button"
                      className={styles.gapActionButton}
                      aria-label={`Add entry on ${day.localDate}`}
                      disabled={editHandlers.isMutating}
                      onClick={(event) => {
                        const defaults = getDefaultNewEntryInterval(
                          day.localDate,
                          reportingTimeZone,
                        );
                        editHandlers.onCreateFromSpan(event.currentTarget, {
                          originLabel: `New entry on ${formatShortLocalDateLabel(day.localDate, reportingTimeZone)}`,
                          suggestedLabel: "",
                          startIso: defaults.startIso,
                          endIso: defaults.endIso,
                          targetDate: day.localDate,
                        });
                      }}
                    >
                      Add entry
                    </button>
                  )}
                </div>
              );
            }

            return placements.map((placement) => {
              const { sliced } = placement;
              const span = sliced.span as EditedTimelineSpanV1;
              const block = blocks.get(placement);
              if (!block) return null;
              const { blockKey } = block;

              const isExactSelected =
                selectedPlacement !== null &&
                selectedPlacement.localDate === day.localDate &&
                selectedPlacement.sliced.selectionKey === sliced.selectionKey &&
                selectedPlacement.sliced.span.start === span.start;
              const isContinuationLinked =
                activeContinuationGroupId !== null &&
                sliced.isOvernightContinuation &&
                sliced.continuationGroupId === activeContinuationGroupId;
              const isDraggingThis =
                activeGesture !== null &&
                (activeGesture.target.blockKey === blockKey ||
                  activeGesture.target.continuationGroupId === sliced.continuationGroupId);
              const isConflictTarget =
                span.kind === "manual-entry" && conflictingEntryIds.has(span.entryId);

              return (
                <WeekBlock
                  key={`${blockKey}:${span.start}`}
                  placement={placement}
                  block={block}
                  lastColumn={columnIndex === slicedWeek.days.length - 1}
                  isExactSelected={isExactSelected}
                  isContinuationLinked={isContinuationLinked}
                  isDraggingThis={isDraggingThis}
                  isConflictTarget={isConflictTarget}
                  selectedButtonRef={selectedButtonRef}
                  gesture={gesture}
                  onSelect={selectBlock}
                  organizationFilter={organizationFilter}
                  projectById={projectById}
                  categoryById={categoryById}
                />
              );
            });
          })}
        </div>
      </div>

      {activeGesture !== null && (
        <WeekGestureGhostPreview
          activeGesture={activeGesture}
          reportingTimeZone={reportingTimeZone}
          onApply={gesture.commitKeyboardGesture}
          onCancel={gesture.cancelGesture}
        />
      )}

      {inspectorHost ? createPortal(inspector, inspectorHost) : inspector}
    </div>
  );
}

interface WeekBlockProps {
  readonly placement: WeeklyGridPlacement;
  readonly block: {
    readonly label: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly durationLabel: string;
    readonly shortDate: string;
    readonly blockKey: string;
    readonly gestureTarget: WeekGestureTarget | null;
  };
  readonly lastColumn: boolean;
  readonly isExactSelected: boolean;
  readonly isContinuationLinked: boolean;
  readonly isDraggingThis: boolean;
  readonly isConflictTarget: boolean;
  readonly selectedButtonRef: RefObject<HTMLButtonElement | null>;
  readonly gesture: WeekGestureController;
  readonly onSelect: (selection: SelectedIntervalRef) => void;
  readonly organizationFilter: TimelineOrganizationFilter;
  readonly projectById: ReadonlyMap<string, ProjectV1>;
  readonly categoryById: ReadonlyMap<string, CategoryV1>;
}

const WeekBlock = memo(function WeekBlock({
  placement, block, lastColumn, isExactSelected, isContinuationLinked, isDraggingThis,
  isConflictTarget, selectedButtonRef, gesture, onSelect, organizationFilter, projectById, categoryById,
}: WeekBlockProps) {
  const { sliced, startRow, endRow, columnIndex } = placement;
  const span = sliced.span as EditedTimelineSpanV1;
  const { label, startTime, endTime, durationLabel, shortDate, blockKey, gestureTarget } = block;
  const isFiltered = hasActiveOrganizationFilter(organizationFilter);
  // Suppress pointer edge handles on dashed midnight continuation seams when the actual
  // start/end lives on an adjacent visible column in this week.
  const showTopResizeHandle =
    gestureTarget !== null && !(span.continuesBefore && columnIndex > 0);
  const showBottomResizeHandle =
    gestureTarget !== null &&
    !(span.continuesAfter && !lastColumn);

  const continuationAria =
    span.continuesBefore && span.continuesAfter
      ? ", spans previous and next day"
      : span.continuesBefore
        ? ", continues from previous day"
        : span.continuesAfter
          ? ", continues into next day"
          : "";

  const minutes = Math.max(1, Math.round(span.durationMs / 60_000));
  const org = getSpanOrganization(span);
  const assignedProject =
    org.projectId !== null ? projectById.get(org.projectId) : undefined;
  const assignedCategory =
    org.categoryId !== null ? categoryById.get(org.categoryId) : undefined;
  const isFilterMatch = matchesOrganizationFilter(span, organizationFilter);
  const categoryLabel = formatOrganizationLabel(assignedCategory);
  const projectLabel = formatOrganizationLabel(assignedProject);
  const filterAria = isFiltered && isFilterMatch ? ", matches filter" : "";
  const orgAria = [
    categoryLabel !== null ? `, ${categoryLabel}` : "",
    projectLabel !== null ? `, ${projectLabel}` : "",
  ].join("");
  const wrapStyle = {
    gridColumn: columnIndex + 2,
    gridRow: `${String(startRow)} / ${String(endRow)}`,
    "--week-block-minutes": minutes,
    ...(span.kind === "active" ? { "--tool-tone": toolIdentity(label, span.site !== undefined).tone } : {}),
    ...getOrganizationColorStyle(assignedCategory?.color ?? null),
  } as CSSProperties;

  return (
    <div
      className={styles.weekBlockWrap}
      style={wrapStyle}
      data-selected={isExactSelected}
      data-dragging={isDraggingThis}
    >
      <button
        ref={isExactSelected ? selectedButtonRef : null}
        type="button"
        className={styles.weekBlock}
        data-kind={span.kind}
        data-muted={isFiltered && !isFilterMatch}
        data-draggable={gestureTarget !== null}
        data-dragging={isDraggingThis}
        data-conflict-target={isConflictTarget}
        data-continues-before={span.continuesBefore}
        data-continues-after={span.continuesAfter}
        data-continuation-group={sliced.continuationGroupId}
        data-continuation-selected={isContinuationLinked}
        aria-pressed={isExactSelected}
        aria-keyshortcuts={
          gestureTarget !== null
            ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+[ Alt+] Alt+- Alt+="
            : undefined
        }
        aria-label={`${shortDate} ${startTime} – ${endTime}, ${label}, ${getBlockKindBadge(span)}${orgAria}, ${durationLabel}${continuationAria}${filterAria}`}
        onPointerDown={
          gestureTarget !== null
            ? (event) => gesture.startPointerGesture(event, gestureTarget, "move")
            : undefined
        }
        onPointerMove={gestureTarget !== null ? gesture.handlePointerMove : undefined}
        onPointerUp={gestureTarget !== null ? gesture.handlePointerUp : undefined}
        onPointerCancel={
          gestureTarget !== null ? gesture.handlePointerCancel : undefined
        }
        onLostPointerCapture={
          gestureTarget !== null ? gesture.handleLostPointerCapture : undefined
        }
        onKeyDown={
          gestureTarget !== null
            ? (event) => handleWeekBlockKeyDown(event, gestureTarget, gesture)
            : undefined
        }
        onClick={() => {
          if (gesture.consumeSuppressedClick(blockKey)) {
            return;
          }
          onSelect({
            localDate: placement.localDate,
            selectionKey: sliced.selectionKey,
            continuationGroupId: sliced.continuationGroupId,
          });
        }}
      >
        <span className={styles.weekBlockContent} data-multi-row={endRow > startRow + 1}>
          {span.continuesBefore && (
            <span className={styles.weekContBadge} aria-hidden="true">
              ← Continued
            </span>
          )}
          <span className={styles.weekBlockTitle}>
            {isFiltered && isFilterMatch && <span aria-hidden="true">✓ </span>}
            {label}
          </span>
          {span.kind === "manual-entry" && (
            <span className={styles.weekKindPill}>{getBlockKindBadge(span)}</span>
          )}
          {(assignedCategory !== undefined || assignedProject !== undefined) && (
            <OrganizationTagBadges
              project={assignedProject}
              category={assignedCategory}
              compact={true}
            />
          )}
          <span className={styles.weekBlockFooter}>
            <span className={styles.weekBlockMeta}>{startTime}</span>
            <span className={styles.weekBlockDuration}>{durationLabel}</span>
          </span>
          {span.continuesAfter && (
            <span className={styles.weekContBadge} aria-hidden="true">
              Continues →
            </span>
          )}
        </span>
      </button>

      {gestureTarget !== null && showTopResizeHandle && (
        <span
          aria-hidden="true"
          className={styles.weekResizeHandleTop}
          title="Drag top edge to resize start (can cross midnight)"
          data-gesture-handle="resize-start"
          onPointerDown={(event) =>
            gesture.startPointerGesture(event, gestureTarget, "resize-start")
          }
          onPointerMove={gesture.handlePointerMove}
          onPointerUp={gesture.handlePointerUp}
          onPointerCancel={gesture.handlePointerCancel}
          onLostPointerCapture={gesture.handleLostPointerCapture}
        />
      )}
      {gestureTarget !== null && showBottomResizeHandle && (
        <span
          aria-hidden="true"
          className={styles.weekResizeHandleBottom}
          title="Drag bottom edge to resize end (can cross midnight)"
          data-gesture-handle="resize-end"
          onPointerDown={(event) =>
            gesture.startPointerGesture(event, gestureTarget, "resize-end")
          }
          onPointerMove={gesture.handlePointerMove}
          onPointerUp={gesture.handlePointerUp}
          onPointerCancel={gesture.handlePointerCancel}
          onLostPointerCapture={gesture.handleLostPointerCapture}
        />
      )}
    </div>
  );
});
