import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
} from "react";
import type {
  EditedTimelineSpanV1,
  IntervalSourceReferenceV1,
  SavedTimelineEntryV1,
  SourceAnchorV1,
} from "../../contracts/index.ts";
import {
  buildWeeklyTimeGrid,
  canMergeSavedEntry,
  canSplitSavedEntry,
  formatDurationMs,
  formatExactDurationMs,
  formatLocalDateTimePreview,
  formatLocalTimeInTimeZone,
  formatShortLocalDateLabel,
  getDefaultNewEntryInterval,
  type WeeklyDaySlice,
  type WeeklyGridPlacement,
  type WeeklyTimelineSliceResult,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";
import type { TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import type { TimelineViewBasis } from "./useDayReview.ts";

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
  readonly slicedWeek: WeeklyTimelineSliceResult;
  readonly viewBasis: TimelineViewBasis;
  readonly selectedDate: string;
  readonly selectedInterval: SelectedIntervalRef | null;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly missingWindowWatcher: boolean;
  readonly savedScrollPositionRef: { readonly current: WeekScrollPosition | null };
  readonly onScrollPositionChange: (position: WeekScrollPosition) => void;
  readonly onSelectDate: (isoDate: string) => void;
  readonly onSelectInterval: (selection: SelectedIntervalRef) => void;
  readonly onOpenInDay: (isoDate: string, selection: SelectedIntervalRef | null) => void;
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
}

const STANDARD_DAY_MS = 24 * 60 * 60_000;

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

function getBlockPrimaryLabel(span: EditedTimelineSpanV1): string {
  switch (span.kind) {
    case "manual-entry":
      return span.label;
    case "active":
      return span.app;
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

function WeekSelectionInspector({
  placement,
  dayRangeEndIso,
  reportingTimeZone,
  savedEntries,
  editHandlers,
  onOpenInDay,
}: {
  readonly placement: WeeklyGridPlacement;
  readonly dayRangeEndIso: string;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly editHandlers?: TimelineCardEditHandlers | undefined;
  readonly onOpenInDay: () => void;
}) {
  const { sliced, localDate } = placement;
  const span = sliced.span as EditedTimelineSpanV1;
  const [detailsOpen, setDetailsOpen] = useState(false);

  const label = getBlockPrimaryLabel(span);
  const badge = getBlockKindBadge(span);
  const dateLabel = formatShortLocalDateLabel(localDate, reportingTimeZone);
  const startTime = formatLocalDateTimePreview(span.start, reportingTimeZone, localDate);
  const endTime = formatLocalDateTimePreview(span.end, reportingTimeZone, localDate, {
    isRangeEnd: true,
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
          <strong className={styles.cardTitle}>{label}</strong>
          <span className={span.kind === "manual-entry" ? styles.manualPill : styles.cardPill}>
            {badge}
          </span>
          <span className={styles.cardMetaText}>
            {dateLabel} · {startTime} – {endTime}
          </span>
        </div>
        <span className={styles.durationBadge}>{exactDuration}</span>
      </div>

      {overnightSummary !== null && (
        <p className={styles.cardContinuation} data-testid="week-inspector-continuation">
          {overnightSummary}
        </p>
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
                      {formatLocalTimeInTimeZone(source.start, reportingTimeZone)} –{" "}
                      {formatLocalTimeInTimeZone(source.end, reportingTimeZone, {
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
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <div className={styles.cardActionRow} role="group" aria-label={`Actions for ${label}`}>
        <button type="button" className={styles.primaryButton} onClick={onOpenInDay}>
          Open in Day view
        </button>

        {editHandlers !== undefined && span.kind === "manual-entry" && savedEntry !== undefined && (
          <>
            <button
              type="button"
              className={styles.cardActionButton}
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
              onClick={() =>
                editHandlers.onCreateFromSpan({
                  originLabel: `From captured ${span.app} (${dateLabel} ${startTime} – ${endTime})`,
                  suggestedLabel: span.app,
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
              className={styles.cardActionButton}
              disabled={editHandlers.isMutating}
              onClick={() =>
                editHandlers.onCorrectCaptured({
                  originLabel: `Captured ${span.app} (${dateLabel} ${startTime} – ${endTime})`,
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
              onClick={() =>
                editHandlers.onCreateFromSpan({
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

        {editHandlers !== undefined && (span.kind === "idle" || span.kind === "unknown") && (
          <button
            type="button"
            className={styles.cardActionButton}
            disabled={editHandlers.isMutating}
            onClick={() =>
              editHandlers.onCreateFromSpan({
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
  slicedWeek,
  viewBasis,
  selectedDate,
  selectedInterval,
  reportingTimeZone,
  savedEntries,
  missingWindowWatcher,
  savedScrollPositionRef,
  onScrollPositionChange,
  onSelectDate,
  onSelectInterval,
  onOpenInDay,
  editHandlers,
}: WeekTimelineGridProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const selectedButtonRef = useRef<HTMLButtonElement>(null);
  const restoredForKeyRef = useRef<string>("");

  const grid = useMemo(
    () => buildWeeklyTimeGrid(slicedWeek.days, viewBasis, reportingTimeZone),
    [slicedWeek.days, viewBasis, reportingTimeZone],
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
    if (button === null) {
      return;
    }
    if (typeof button.scrollIntoView === "function") {
      button.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [restoreKey, savedScrollPositionRef]);

  const handleViewportFocus = (event: ReactFocusEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLElement && event.target.matches("button:focus-visible")) {
      event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };

  const totalGridRows = Math.max(grid.slots.length + 1, 2);
  const selectedDayRangeEnd =
    selectedPlacement !== null
      ? (slicedWeek.days.find((d) => d.localDate === selectedPlacement.localDate)?.range.end ??
        slicedWeek.week.end)
      : slicedWeek.week.end;

  return (
    <div className={styles.weekContainer}>
      <div className={styles.privacyHint}>
        <DayReviewIcon name="lock" />
        <span>
          Window titles and entry notes stay hidden until you expand them in the selected interval
          details below. Select any day header or block to inspect or open in Day view.
        </span>
      </div>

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
        }}
        onFocus={handleViewportFocus}
      >
        <div
          className={styles.weekGrid}
          data-testid="week-timeline-grid"
          data-has-repeated-dst={grid.hasRepeatedDstHour}
        >
          {slicedWeek.days.map((day, index) => {
            const { shortLabel, dstBadge } = getColumnHeaderParts(day, reportingTimeZone);
            const activeMs =
              viewBasis === "edited" ? day.editedTotals.activeMs : day.observedTotals.activeMs;
            const isSelectedDay = day.localDate === selectedDate;

            return (
              <button
                key={day.localDate}
                type="button"
                className={styles.weekColumnHeader}
                style={{ gridColumn: index + 2 }}
                aria-pressed={isSelectedDay}
                aria-label={`${shortLabel}, ${formatDurationMs(activeMs)} active${dstBadge !== null ? `, ${dstBadge}` : ""}`}
                data-testid={`week-col-header-${day.localDate}`}
                onClick={() => onSelectDate(day.localDate)}
              >
                <span className={styles.weekHeaderDate}>{shortLabel}</span>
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
                      onClick={() => {
                        const defaults = getDefaultNewEntryInterval(
                          day.localDate,
                          reportingTimeZone,
                        );
                        editHandlers.onCreateFromSpan({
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

            const activeContinuationGroupId =
              selectedPlacement?.sliced.continuationGroupId ??
              selectedInterval?.continuationGroupId ??
              null;

            return placements.map((placement) => {
              const { sliced, startRow, endRow } = placement;
              const span = sliced.span as EditedTimelineSpanV1;
              const label = getBlockPrimaryLabel(span);
              const startTime = formatLocalDateTimePreview(
                span.start,
                reportingTimeZone,
                day.localDate,
              );
              const endTime = formatLocalDateTimePreview(
                span.end,
                reportingTimeZone,
                day.localDate,
                {
                  isRangeEnd: true,
                  rangeEndIso: day.range.end,
                },
              );
              const durationLabel = formatDurationMs(span.durationMs);
              const shortDate = formatShortLocalDateLabel(day.localDate, reportingTimeZone);

              const isExactSelected =
                selectedPlacement !== null &&
                selectedPlacement.localDate === day.localDate &&
                selectedPlacement.sliced.selectionKey === sliced.selectionKey &&
                selectedPlacement.sliced.span.start === span.start;
              const isContinuationLinked =
                activeContinuationGroupId !== null &&
                sliced.isOvernightContinuation &&
                sliced.continuationGroupId === activeContinuationGroupId;

              const continuationAria =
                span.continuesBefore && span.continuesAfter
                  ? ", spans previous and next day"
                  : span.continuesBefore
                    ? ", continues from previous day"
                    : span.continuesAfter
                      ? ", continues into next day"
                      : "";

              const minutes = Math.max(1, Math.round(span.durationMs / 60_000));
              const blockStyle = {
                gridColumn: columnIndex + 2,
                gridRow: `${String(startRow)} / ${String(endRow)}`,
                "--week-block-minutes": minutes,
              } as CSSProperties;

              return (
                <button
                  key={`${day.localDate}:${sliced.selectionKey}:${span.start}`}
                  ref={isExactSelected ? selectedButtonRef : null}
                  type="button"
                  className={styles.weekBlock}
                  style={blockStyle}
                  data-kind={span.kind}
                  data-continues-before={span.continuesBefore}
                  data-continues-after={span.continuesAfter}
                  data-continuation-group={sliced.continuationGroupId}
                  data-continuation-selected={isContinuationLinked}
                  aria-pressed={isExactSelected}
                  aria-label={`${shortDate} ${startTime} – ${endTime}, ${label}, ${getBlockKindBadge(span)}, ${durationLabel}${continuationAria}`}
                  onClick={() => {
                    onSelectDate(day.localDate);
                    onSelectInterval({
                      localDate: day.localDate,
                      selectionKey: sliced.selectionKey,
                      continuationGroupId: sliced.continuationGroupId,
                    });
                  }}
                >
                  {span.continuesBefore && (
                    <span className={styles.weekContBadge} aria-hidden="true">
                      ← Continued
                    </span>
                  )}
                  <span className={styles.weekBlockTitle}>{label}</span>
                  {span.kind === "manual-entry" && (
                    <span className={styles.weekKindPill}>{getBlockKindBadge(span)}</span>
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
                  {isExactSelected && (
                    <>
                      <span aria-hidden="true" className={styles.weekGripTop} />
                      <span aria-hidden="true" className={styles.weekGripBottom} />
                    </>
                  )}
                </button>
              );
            });
          })}
        </div>
      </div>

      {selectedPlacement !== null && (
        <WeekSelectionInspector
          key={`${selectedPlacement.localDate}:${selectedPlacement.sliced.selectionKey}`}
          placement={selectedPlacement}
          dayRangeEndIso={selectedDayRangeEnd}
          reportingTimeZone={reportingTimeZone}
          savedEntries={savedEntries}
          editHandlers={editHandlers}
          onOpenInDay={() =>
            onOpenInDay(selectedPlacement.localDate, {
              localDate: selectedPlacement.localDate,
              selectionKey: selectedPlacement.sliced.selectionKey,
              continuationGroupId: selectedPlacement.sliced.continuationGroupId,
            })
          }
        />
      )}
    </div>
  );
}
