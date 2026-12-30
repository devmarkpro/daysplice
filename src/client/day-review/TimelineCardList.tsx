import { useId, useState } from "react";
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
  formatDurationMs,
  formatLocalTimeInTimeZone,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";

type ManualEntrySpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "manual-entry" }>;
type HiddenSpanV1 = Extract<EditedTimelineSpanV1, { readonly kind: "hidden" }>;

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
}

export interface TimelineCardListProps {
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
}

function getSpanKey(span: EditedTimelineSpanV1): string {
  if (span.kind === "manual-entry") {
    return `manual:${span.entryId}:${span.start}:${span.end}`;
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
  reportingTimeZone,
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
}: {
  readonly span: ManualEntrySpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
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

  return (
    <li className={styles.timelineRow}>
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div className={styles.cardShell} data-kind="manual-entry" data-expanded={isExpanded}>
        <button
          type="button"
          className={styles.cardTrigger}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          onClick={onToggle}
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
              <p className={styles.sourceMeta}>
                Captured anchor status: {sourceStatusLabel}
              </p>
            )}
            {editHandlers !== undefined && savedEntry !== undefined && (
              <div className={styles.cardActionRow} role="group" aria-label={`Actions for ${span.label}`}>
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
      </div>
    </li>
  );
}

function HiddenSpanRow({
  span,
  reportingTimeZone,
  rangeEndIso,
  editHandlers,
}: {
  readonly span: HiddenSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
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
  reportingTimeZone,
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
}: {
  readonly span: ActiveTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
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

  return (
    <li className={styles.timelineRow}>
      <span className={styles.rulerTick} aria-hidden="true">
        {startTime}
      </span>
      <div className={styles.cardShell} data-kind="active" data-expanded={isExpanded}>
        <button
          type="button"
          className={styles.cardTrigger}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          onClick={onToggle}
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
      </div>
    </li>
  );
}

function IdleSpanRow({
  span,
  reportingTimeZone,
  rangeEndIso,
  editHandlers,
}: {
  readonly span: IdleTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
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
  rangeEndIso,
  isExpanded,
  onToggle,
  editHandlers,
}: {
  readonly span: UnknownTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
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
  spans,
  reportingTimeZone,
  rangeEndIso,
  editHandlers,
}: TimelineCardListProps) {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());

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
    <div className={styles.timelineViewport} role="region" aria-label="Day timeline">
      <div className={styles.privacyHint}>
        <DayReviewIcon name="lock" />
        <span>Window titles and entry notes stay hidden until you expand a card.</span>
      </div>
      <ul className={styles.timelineList}>
        {spans.map((span) => {
          const spanKey = getSpanKey(span);
          const isExpanded = expandedKeys.has(spanKey);

          if (span.kind === "manual-entry") {
            return (
              <ManualEntrySpanRow
                key={spanKey}
                span={span}
                reportingTimeZone={reportingTimeZone}
                rangeEndIso={rangeEndIso}
                isExpanded={isExpanded}
                onToggle={() => toggleSpan(spanKey)}
                editHandlers={editHandlers}
              />
            );
          }

          if (span.kind === "hidden") {
            return (
              <HiddenSpanRow
                key={spanKey}
                span={span}
                reportingTimeZone={reportingTimeZone}
                rangeEndIso={rangeEndIso}
                editHandlers={editHandlers}
              />
            );
          }

          if (span.kind === "active") {
            return (
              <ActiveSpanRow
                key={spanKey}
                span={span}
                reportingTimeZone={reportingTimeZone}
                rangeEndIso={rangeEndIso}
                isExpanded={isExpanded}
                onToggle={() => toggleSpan(spanKey)}
                editHandlers={editHandlers}
              />
            );
          }

          if (span.kind === "idle") {
            return (
              <IdleSpanRow
                key={spanKey}
                span={span}
                reportingTimeZone={reportingTimeZone}
                rangeEndIso={rangeEndIso}
                editHandlers={editHandlers}
              />
            );
          }

          return (
            <UnknownSpanRow
              key={spanKey}
              span={span}
              reportingTimeZone={reportingTimeZone}
              rangeEndIso={rangeEndIso}
              isExpanded={isExpanded}
              onToggle={() => toggleSpan(spanKey)}
              editHandlers={editHandlers}
            />
          );
        })}
      </ul>
    </div>
  );
}
