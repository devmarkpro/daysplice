import type { DiscoveredDeviceV1 } from "../../contracts/index.ts";
import { formatLocalDateLabel } from "../../domain/index.ts";
import type { DayspliceClient } from "../api/index.ts";
import styles from "./DayReview.module.css";
import { DaySummarySidebar } from "./DaySummarySidebar.tsx";
import { DEMO_DEVICE_DISPLAY_NAMES } from "./demoClient.ts";
import { DayReviewIcon } from "./Icons.tsx";
import { TimelineCardList } from "./TimelineCardList.tsx";
import {
  useDayReview,
  type LoadError,
  type ReviewMode,
} from "./useDayReview.ts";

export interface DayReviewProps {
  readonly liveClient: DayspliceClient;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
}

function getDeviceLabel(device: DiscoveredDeviceV1, mode: ReviewMode): string {
  const baseName =
    mode === "demo"
      ? (DEMO_DEVICE_DISPLAY_NAMES[device.deviceId] ?? device.hostname)
      : device.hostname;
  if (device.watchers.window === "missing") {
    return `${baseName} (No window watcher)`;
  }
  if (device.watchers.afk === "missing" && !baseName.includes("No Idle Watcher")) {
    return `${baseName} (No idle watcher)`;
  }
  return baseName;
}

function ErrorStatePanel({
  error,
  onRetry,
  onOpenDemo,
}: {
  readonly error: LoadError;
  readonly onRetry: () => void;
  readonly onOpenDemo: () => void;
}) {
  const isAuthError = error.code === "activitywatch-auth-required";
  const isUnavailable = error.code === "activitywatch-unavailable";

  let heading = "Unable to load activity";
  let description = error.message;
  if (isAuthError) {
    heading = "ActivityWatch authentication required";
    description =
      "ActivityWatch rejected the request because credentials are required. Configure an owner-only API key on the local Daysplice service and retry.";
  } else if (isUnavailable) {
    heading = "ActivityWatch is unavailable";
    description =
      "Could not connect to the local ActivityWatch server. Start ActivityWatch locally and retry, or explore the synthetic demo.";
  }

  return (
    <div className={styles.statePanel} role="alert" data-state={isAuthError ? "auth" : "error"}>
      <span className={styles.stateIcon} data-tone="error">
        <DayReviewIcon name={isAuthError ? "lock" : "alert"} />
      </span>
      <h2>{heading}</h2>
      <p className={styles.stateCopy}>{description}</p>
      <div className={styles.stateActions}>
        <button type="button" className={styles.primaryButton} onClick={onRetry}>
          Retry connection
        </button>
        <button type="button" className={styles.secondaryButton} onClick={onOpenDemo}>
          Open Demo mode
        </button>
      </div>
    </div>
  );
}

function resolveReportingTimeZone(review: ReturnType<typeof useDayReview>): string | null {
  if (review.timeline?.status === "ready") {
    return review.timeline.data.reportingTimeZone;
  }
  if (review.devices.status === "ready") {
    return review.devices.data.reportingTimeZone;
  }
  if (review.health.status === "ready") {
    return review.health.data.reportingTimeZone;
  }
  return null;
}

function resolveActiveError(review: ReturnType<typeof useDayReview>): LoadError | null {
  if (review.health.status === "error") {
    return review.health.error;
  }
  if (review.devices.status === "error") {
    return review.devices.error;
  }
  if (review.timeline?.status === "error") {
    return review.timeline.error;
  }
  return null;
}

export function DayReview({
  liveClient,
  initialMode,
  initialDate,
  initialDeviceId,
}: DayReviewProps) {
  const review = useDayReview({
    liveClient,
    ...(initialMode !== undefined ? { initialMode } : {}),
    ...(initialDate !== undefined ? { initialDate } : {}),
    ...(initialDeviceId !== undefined ? { initialDeviceId } : {}),
  });

  const reportingTimeZone = resolveReportingTimeZone(review);

  const headingLabel =
    review.selectedDate !== null && reportingTimeZone !== null
      ? formatLocalDateLabel(review.selectedDate, reportingTimeZone)
      : "Day review";

  const deviceList = review.devices.status === "ready" ? review.devices.data.devices : [];
  const activeDevice =
    deviceList.find((device) => device.deviceId === review.selectedDeviceId) ?? null;

  const isDateNavigationReady = review.selectedDate !== null;
  const activeError = resolveActiveError(review);

  const isLoading =
    activeError === null &&
    (review.health.status === "loading" ||
      review.devices.status === "loading" ||
      review.timeline?.status === "loading");

  const readyTimeline = review.timeline?.status === "ready" ? review.timeline.data : null;

  function renderMainContent() {
    if (activeError !== null) {
      return (
        <ErrorStatePanel
          error={activeError}
          onRetry={review.retry}
          onOpenDemo={() => review.setMode("demo")}
        />
      );
    }

    if (isLoading) {
      return (
        <div className={styles.statePanel} role="status" aria-live="polite">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="clock" />
          </span>
          <h2>Loading day activity…</h2>
          <p className={styles.stateCopy}>Reconstructing observed intervals in {reportingTimeZone ?? "reporting timezone"}.</p>
        </div>
      );
    }

    if (review.devices.status === "ready" && review.devices.data.devices.length === 0) {
      return (
        <div className={styles.statePanel} role="status">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="monitor" />
          </span>
          <h2>No ActivityWatch watchers found</h2>
          <p className={styles.stateCopy}>
            ActivityWatch is reachable, but no window or idle watcher buckets were discovered yet.
          </p>
          <div className={styles.stateActions}>
            <button type="button" className={styles.primaryButton} onClick={review.retry}>
              Retry discovery
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => review.setMode("demo")}
            >
              Open Demo mode
            </button>
          </div>
        </div>
      );
    }

    if (readyTimeline === null) {
      return null;
    }

    if (readyTimeline.state === "empty") {
      return (
        <div className={styles.statePanel} role="status">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="clock" />
          </span>
          <h2>No activity recorded</h2>
          <p className={styles.stateCopy}>
            No window or idle events were returned for {headingLabel}. Use the date controls above
            to inspect another day.
          </p>
        </div>
      );
    }

    if (readyTimeline.state === "missing-watcher" && readyTimeline.spans.length === 0) {
      return (
        <div className={styles.statePanel} role="status">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="info" />
          </span>
          <h2>Window watcher missing</h2>
          <p className={styles.stateCopy}>
            This device does not report a window watcher bucket, and no idle spans were found for{" "}
            {headingLabel}.
          </p>
        </div>
      );
    }

    return (
      <>
        {readyTimeline.device.watchers.afk === "missing" && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="info" />
            <span>
              Idle watcher missing for this device. Confirmed active total stays 0m; expand Unknown
              cards below to inspect captured window details.
            </span>
          </div>
        )}

        {readyTimeline.state === "missing-watcher" && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="info" />
            <span>
              Window watcher missing for this device. Only idle and missing-window spans can be
              shown.
            </span>
          </div>
        )}

        {readyTimeline.truncated && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="alert" />
            <span>
              Partial coverage: {String(readyTimeline.incompleteRanges.length)} upstream read{" "}
              {readyTimeline.incompleteRanges.length === 1 ? "range was" : "ranges were"} incomplete.
              Uncertain idle periods are excluded from confirmed active totals.
            </span>
          </div>
        )}

        <TimelineCardList
          key={`${review.mode}:${readyTimeline.device.deviceId}:${readyTimeline.range.start}`}
          spans={readyTimeline.spans}
          reportingTimeZone={readyTimeline.reportingTimeZone}
          rangeEndIso={readyTimeline.range.end}
        />
      </>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.masthead}>
        <div className={styles.container}>
          <div className={styles.brandGroup}>
            <a href="/" className={styles.brand}>
              <svg className={styles.brandMark} viewBox="0 0 30 30" fill="currentColor" aria-hidden="true">
                <path d="M3 3h7v24H3zM14 3h1a12 12 0 0 1 11 8H14zm0 12h13a12 12 0 0 1-13 12z" />
              </svg>
              Daysplice
            </a>
            <span className={styles.mastheadLabel}>Day review</span>
          </div>

          <div className={styles.mastheadTools}>
            {review.mode === "demo" && (
              <span className={styles.demoPill} data-testid="demo-badge">
                Demo · Synthetic data
              </span>
            )}
            <div className={styles.modeSwitch} role="group" aria-label="Data source mode">
              <button
                type="button"
                aria-pressed={review.mode === "live"}
                onClick={() => review.setMode("live")}
              >
                Live
              </button>
              <button
                type="button"
                aria-pressed={review.mode === "demo"}
                onClick={() => review.setMode("demo")}
              >
                Demo
              </button>
            </div>
            <a href="/design" className={styles.designLink}>
              Design showcase
            </a>
          </div>
        </div>
      </header>

      <main className={styles.container}>
        <div className={styles.toolbar}>
          <div className={styles.dateGroup}>
            <h1 className={styles.pageTitle}>{headingLabel}</h1>
            <div className={styles.dateControls}>
              <div className={styles.stepButtons}>
                <button
                  type="button"
                  aria-label="Previous day"
                  disabled={!isDateNavigationReady}
                  onClick={review.goToPreviousDay}
                >
                  <DayReviewIcon name="left" />
                </button>
                <button
                  type="button"
                  className={styles.todayButton}
                  disabled={!isDateNavigationReady || review.selectedDate === review.todayDate}
                  onClick={review.goToToday}
                >
                  {review.mode === "demo" ? "Demo day 1" : "Today"}
                </button>
                <button
                  type="button"
                  aria-label="Next day"
                  disabled={!isDateNavigationReady}
                  onClick={review.goToNextDay}
                >
                  <DayReviewIcon name="right" />
                </button>
              </div>
              <input
                type="date"
                className={styles.dateInput}
                aria-label="Select date"
                value={review.selectedDate ?? ""}
                disabled={!isDateNavigationReady}
                onChange={(event) => review.setDate(event.target.value)}
              />
            </div>
          </div>

          <div className={styles.deviceControl}>
            <label className={styles.deviceSelectShell}>
              <span className={styles.selectIconLeft}>
                <DayReviewIcon name="monitor" />
              </span>
              <select
                aria-label="Device"
                value={review.selectedDeviceId ?? ""}
                disabled={deviceList.length === 0}
                onChange={(event) => review.setDeviceId(event.target.value)}
              >
                {deviceList.length === 0 ? (
                  <option value="">No devices</option>
                ) : (
                  deviceList.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {getDeviceLabel(device, review.mode)}
                    </option>
                  ))
                )}
              </select>
              <span className={styles.selectIconRight}>
                <DayReviewIcon name="down" />
              </span>
            </label>
          </div>
        </div>

        <div className={styles.workspace}>
          <section className={styles.timelinePanel} aria-label="Observed day activity">
            <div className={styles.panelHeader}>
              <span className={styles.panelDevice}>
                <DayReviewIcon name="monitor" />
                {activeDevice !== null ? getDeviceLabel(activeDevice, review.mode) : "No device selected"}
              </span>
              <span className={styles.panelZone}>
                <DayReviewIcon name="clock" />
                {reportingTimeZone ?? "—"}
              </span>
            </div>

            {renderMainContent()}
          </section>

          <DaySummarySidebar
            mode={review.mode}
            selectedDate={review.selectedDate}
            reportingTimeZone={reportingTimeZone}
            health={review.health}
            timeline={review.timeline}
            onRefresh={review.retry}
          />
        </div>
      </main>
    </div>
  );
}
