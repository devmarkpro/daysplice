import type { EditedTimelineResponseV1, HealthResponseV1 } from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatShortLocalDateLabel,
  getEditedCoverageTotalMs,
  getObservedCoverageTotalMs,
  summarizeObservedApps,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import type { AsyncResource, ReviewMode, TimelineViewBasis } from "./useDayReview.ts";

export interface DaySummarySidebarProps {
  readonly mode: ReviewMode;
  readonly viewBasis: TimelineViewBasis;
  readonly selectedDate: string | null;
  readonly reportingTimeZone: string | null;
  readonly health: AsyncResource<HealthResponseV1>;
  readonly timeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly onRefresh: () => void;
}

function ServiceStatusBody({
  mode,
  health,
}: {
  readonly mode: ReviewMode;
  readonly health: AsyncResource<HealthResponseV1>;
}) {
  if (mode === "demo") {
    return (
      <p className={styles.sideCopy}>
        Using the bundled synthetic week through the shared interval calculation. Demo edits stay in
        memory with zero ActivityWatch traffic.
      </p>
    );
  }
  if (health.status === "ready") {
    return (
      <dl className={styles.serviceDetails}>
        <div className={styles.serviceRow}>
          <dt>Contract</dt>
          <dd>v{health.data.contractVersion}</dd>
        </div>
        <div className={styles.serviceRow}>
          <dt>Application</dt>
          <dd>{health.data.appVersion}</dd>
        </div>
        <div className={styles.serviceRow}>
          <dt>Timezone</dt>
          <dd>{health.data.reportingTimeZone}</dd>
        </div>
      </dl>
    );
  }
  if (health.status === "error") {
    return <p className={styles.sideCopy}>{health.error.message}</p>;
  }
  return <p className={styles.sideCopy}>Checking the local loopback service…</p>;
}

export function DaySummarySidebar({
  mode,
  viewBasis,
  selectedDate,
  reportingTimeZone,
  health,
  timeline,
  onRefresh,
}: DaySummarySidebarProps) {
  const readyTimeline = timeline?.status === "ready" ? timeline.data : null;
  const observedTotals = readyTimeline?.observed.totals ?? { activeMs: 0, idleMs: 0, unknownMs: 0 };
  const editedTotals = readyTimeline?.edited.totals ?? {
    activeMs: 0,
    observedActiveMs: 0,
    manualEntryMs: 0,
    hiddenMs: 0,
    idleMs: 0,
    unknownMs: 0,
  };
  const totalObservedMs = getObservedCoverageTotalMs(observedTotals);
  const totalEditedMs = getEditedCoverageTotalMs(editedTotals);
  const appSummaries =
    readyTimeline !== null ? summarizeObservedApps(readyTimeline.observed.spans) : [];

  const shortDate =
    selectedDate !== null && reportingTimeZone !== null
      ? formatShortLocalDateLabel(selectedDate, reportingTimeZone)
      : null;

  let serviceBadgeText = "Checking";
  let serviceBadgeTone: "neutral" | "ok" | "error" = "neutral";
  if (mode === "demo") {
    serviceBadgeText = "Demo";
    serviceBadgeTone = "ok";
  } else if (health.status === "ready") {
    serviceBadgeText = "Ready";
    serviceBadgeTone = "ok";
  } else if (health.status === "error") {
    serviceBadgeText = "Unavailable";
    serviceBadgeTone = "error";
  }

  return (
    <aside className={styles.sidebar} aria-label="Day summary">
      <section
        className={styles.sideCard}
        data-active-basis={viewBasis === "edited"}
        aria-labelledby="edited-totals-heading"
      >
        <div className={styles.sideCardHeader}>
          <h2 id="edited-totals-heading">Edited</h2>
          {shortDate !== null && <span className={styles.metaText}>{shortDate}</span>}
        </div>

        <strong className={styles.totalValue} data-testid="edited-active-total">
          {readyTimeline !== null ? formatDurationMs(editedTotals.activeMs) : "—"}
        </strong>

        {readyTimeline !== null && totalEditedMs > 0 && (
          <div className={styles.breakdownBar} aria-hidden="true">
            {editedTotals.observedActiveMs > 0 && (
              <span
                className={styles.barSegmentActive}
                style={{ flex: editedTotals.observedActiveMs }}
              />
            )}
            {editedTotals.manualEntryMs > 0 && (
              <span
                className={styles.barSegmentManual}
                style={{ flex: editedTotals.manualEntryMs }}
              />
            )}
            {editedTotals.hiddenMs > 0 && (
              <span className={styles.barSegmentHidden} style={{ flex: editedTotals.hiddenMs }} />
            )}
            {editedTotals.idleMs > 0 && (
              <span className={styles.barSegmentIdle} style={{ flex: editedTotals.idleMs }} />
            )}
            {editedTotals.unknownMs > 0 && (
              <span
                className={styles.barSegmentUnknown}
                style={{ flex: editedTotals.unknownMs }}
              />
            )}
          </div>
        )}

        <dl className={styles.totalsList}>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotActive} aria-hidden="true" />
              Observed kept
            </dt>
            <dd className={styles.totalsMetric} data-testid="edited-observed-kept">
              {readyTimeline !== null ? formatDurationMs(editedTotals.observedActiveMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotManual} aria-hidden="true" />
              Manual entries
            </dt>
            <dd className={styles.totalsMetric} data-testid="edited-manual-total">
              {readyTimeline !== null ? formatDurationMs(editedTotals.manualEntryMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotHidden} aria-hidden="true" />
              Hidden
            </dt>
            <dd className={styles.totalsMetric} data-testid="edited-hidden-total">
              {readyTimeline !== null ? formatDurationMs(editedTotals.hiddenMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotIdle} aria-hidden="true" />
              Idle
            </dt>
            <dd className={styles.totalsMetric} data-testid="edited-idle-total">
              {readyTimeline !== null ? formatDurationMs(editedTotals.idleMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotUnknown} aria-hidden="true" />
              Unknown
            </dt>
            <dd className={styles.totalsMetric} data-testid="edited-unknown-total">
              {readyTimeline !== null ? formatDurationMs(editedTotals.unknownMs) : "—"}
            </dd>
          </div>
        </dl>

        <p className={styles.zoneFootnote}>
          Manual entries replace covered Observed time in Edited.
        </p>
      </section>

      <section
        className={styles.sideCard}
        data-active-basis={viewBasis === "observed"}
        aria-labelledby="observed-totals-heading"
      >
        <div className={styles.sideCardHeader}>
          <h2 id="observed-totals-heading">Observed</h2>
          {shortDate !== null && <span className={styles.metaText}>{shortDate}</span>}
        </div>

        <strong className={styles.totalValue} data-testid="observed-active-total">
          {readyTimeline !== null ? formatDurationMs(observedTotals.activeMs) : "—"}
        </strong>

        {readyTimeline !== null && totalObservedMs > 0 && (
          <div className={styles.breakdownBar} aria-hidden="true">
            {observedTotals.activeMs > 0 && (
              <span
                className={styles.barSegmentActive}
                style={{ flex: observedTotals.activeMs }}
              />
            )}
            {observedTotals.idleMs > 0 && (
              <span className={styles.barSegmentIdle} style={{ flex: observedTotals.idleMs }} />
            )}
            {observedTotals.unknownMs > 0 && (
              <span
                className={styles.barSegmentUnknown}
                style={{ flex: observedTotals.unknownMs }}
              />
            )}
          </div>
        )}

        <dl className={styles.totalsList}>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotActive} aria-hidden="true" />
              Confirmed active
            </dt>
            <dd className={styles.totalsMetric}>
              {readyTimeline !== null ? formatDurationMs(observedTotals.activeMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotIdle} aria-hidden="true" />
              Idle
            </dt>
            <dd className={styles.totalsMetric}>
              {readyTimeline !== null ? formatDurationMs(observedTotals.idleMs) : "—"}
            </dd>
          </div>
          <div className={styles.totalsRow}>
            <dt className={styles.totalsTerm}>
              <span className={styles.dotUnknown} aria-hidden="true" />
              Unknown
            </dt>
            <dd className={styles.totalsMetric}>
              {readyTimeline !== null ? formatDurationMs(observedTotals.unknownMs) : "—"}
            </dd>
          </div>
        </dl>

        {reportingTimeZone !== null && (
          <p className={styles.zoneFootnote}>Reporting timezone: {reportingTimeZone}</p>
        )}
      </section>

      {appSummaries.length > 0 && (
        <section className={styles.sideCard} aria-labelledby="observed-apps-heading">
          <div className={styles.sideCardHeader}>
            <h2 id="observed-apps-heading">Applications</h2>
            <span className={styles.metaText}>{String(appSummaries.length)} active</span>
          </div>
          <table className={styles.appsTable} aria-label="Observed active time by application">
            <tbody>
              {appSummaries.map((entry) => (
                <tr key={entry.app}>
                  <th scope="row">{entry.app}</th>
                  <td>{formatDurationMs(entry.durationMs)}</td>
                  <td className={styles.percentCell}>{entry.percent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className={styles.sideCard} aria-labelledby="service-status-heading">
        <div className={styles.sideCardHeader}>
          <h2 id="service-status-heading">
            {mode === "demo" ? "Demo dataset" : "Local service"}
          </h2>
          <span
            className={styles.statusBadge}
            data-tone={serviceBadgeTone}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {serviceBadgeText}
          </span>
        </div>

        <ServiceStatusBody mode={mode} health={health} />

        {mode === "live" && (
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={onRefresh}
            disabled={health.status === "loading"}
          >
            Refresh
          </button>
        )}
      </section>
    </aside>
  );
}
