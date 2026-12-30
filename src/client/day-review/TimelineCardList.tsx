import { useId, useState } from "react";
import type {
  ActiveTimelineSpanV1,
  IdleTimelineSpanV1,
  IntervalSourceReferenceV1,
  TimelineSpanV1,
  UnknownTimelineSpanV1,
} from "../../contracts/index.ts";
import { formatDurationMs, formatLocalTimeInTimeZone } from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";

export interface TimelineCardListProps {
  readonly spans: readonly TimelineSpanV1[];
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
}

function getSpanKey(span: TimelineSpanV1): string {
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

function ActiveSpanRow({
  span,
  reportingTimeZone,
  rangeEndIso,
  isExpanded,
  onToggle,
}: {
  readonly span: ActiveTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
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
}: {
  readonly span: IdleTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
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
}: {
  readonly span: UnknownTimelineSpanV1;
  readonly reportingTimeZone: string;
  readonly rangeEndIso: string;
  readonly isExpanded: boolean;
  readonly onToggle: () => void;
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
        <span>Window titles stay hidden until you expand a card.</span>
      </div>
      <ul className={styles.timelineList}>
        {spans.map((span) => {
          const spanKey = getSpanKey(span);
          const isExpanded = expandedKeys.has(spanKey);

          if (span.kind === "active") {
            return (
              <ActiveSpanRow
                key={spanKey}
                span={span}
                reportingTimeZone={reportingTimeZone}
                rangeEndIso={rangeEndIso}
                isExpanded={isExpanded}
                onToggle={() => toggleSpan(spanKey)}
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
            />
          );
        })}
      </ul>
    </div>
  );
}
