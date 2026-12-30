import { useCallback, useEffect, useMemo, useState } from "react";
import type { HealthResponseV1 } from "../contracts/health.ts";
import {
  createDayspliceClient,
  createHttpTransport,
  type DayspliceClient,
} from "./api/index.ts";
import styles from "./App.module.css";

type HealthState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly data: HealthResponseV1 }
  | { readonly status: "error"; readonly message: string };

export interface AppProps {
  readonly client?: DayspliceClient;
}

export function App({ client }: AppProps) {
  const activeClient = useMemo(
    () => client ?? createDayspliceClient(createHttpTransport()),
    [client],
  );
  const [healthEntry, setHealthEntry] = useState<{
    readonly client: DayspliceClient;
    readonly state: HealthState;
  }>(() => ({
    client: activeClient,
    state: { status: "loading" },
  }));
  const [attempt, setAttempt] = useState(0);

  const handleRetry = useCallback(() => {
    setHealthEntry({ client: activeClient, state: { status: "loading" } });
    setAttempt((current) => current + 1);
  }, [activeClient]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadHealth(): Promise<void> {
      try {
        const data = await activeClient.getHealth(controller.signal);
        if (!controller.signal.aborted) {
          setHealthEntry({ client: activeClient, state: { status: "ready", data } });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Unable to reach the local Daysplice service.";
        setHealthEntry({ client: activeClient, state: { status: "error", message } });
      }
    }

    void loadHealth();

    return () => {
      controller.abort();
    };
  }, [activeClient, attempt]);

  const health: HealthState =
    healthEntry.client === activeClient ? healthEntry.state : { status: "loading" };

  const badgeLabel =
    health.status === "loading" ? "Checking" : health.status === "ready" ? "Ready" : "Unavailable";
  const badgeClassName =
    health.status === "ready"
      ? `${styles.badge} ${styles.badgeReady}`
      : health.status === "error"
        ? `${styles.badge} ${styles.badgeError}`
        : styles.badge;

  return (
    <main className={styles.shell}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Local workspace shell</p>
        <h1 className={styles.title}>Daysplice</h1>
        <p className={styles.subtitle}>
          Shape your time locally. Timeline review and editing features land in upcoming milestones.
        </p>
        <a href="/design" className={styles.showcase}>Explore the design showcase</a>
      </header>

      <section className={styles.panel} aria-labelledby="service-status-heading">
        <div className={styles.panelHeader}>
          <h2 id="service-status-heading" className={styles.panelTitle}>
            Local service status
          </h2>
          <span
            className={badgeClassName}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {badgeLabel}
          </span>
        </div>

        {health.status === "loading" && (
          <p className={styles.message}>Checking the local loopback service…</p>
        )}

        {health.status === "ready" && (
          <>
            <p className={styles.message}>
              Connected to the local Daysplice service over loopback without contacting
              ActivityWatch.
            </p>
            <dl className={styles.details}>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Contract</dt>
                <dd className={styles.detailValue}>v{health.data.contractVersion}</dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Application</dt>
                <dd className={styles.detailValue}>{health.data.appVersion}</dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Reporting timezone</dt>
                <dd className={styles.detailValue}>{health.data.reportingTimeZone}</dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>ActivityWatch</dt>
                <dd className={styles.detailValue}>Not contacted</dd>
              </div>
            </dl>
          </>
        )}

        {health.status === "error" && (
          <p className={styles.message}>{health.message}</p>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={handleRetry}
            disabled={health.status === "loading"}
          >
            {health.status === "error" ? "Retry connection" : "Refresh status"}
          </button>
        </div>
      </section>
    </main>
  );
}
