/** Tells the UI when the local service no longer knows this tab's session, usually because it restarted. */
export interface SessionStatus {
  isLost(): boolean;
  subscribe(listener: () => void): () => void;
}

export const SESSION_LOST_MESSAGE = "Daysplice restarted. Reload this tab to continue.";

/** A confirmation check that takes longer than this can't hold a failed save open. */
export const SESSION_CHECK_TIMEOUT_MS = 5_000;

/**
 * Tracks whether this tab still has a UI session.
 * The service keeps sessions in memory and only issues a new cookie on a top-level page load,
 * so a 401 after the tab had a session means a reload is the only way back.
 * A 401 from any other route is confirmed with one session check first, because a stale CSRF token
 * also answers 401 while the session itself is fine.
 */
export function createSessionTracker(checkSession: () => Promise<number>) {
  let hadSession = false;
  let lost = false;
  let pendingCheck: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();

  function markLost(): void {
    if (lost) return;
    lost = true;
    for (const listener of [...listeners]) listener();
  }

  function confirmLost(): Promise<boolean> {
    pendingCheck ??= checkSession()
      .then(
        (status) => {
          if (status === 401) markLost();
          return lost;
        },
        // A failed or timed-out check means the service is unreachable, which is a different problem.
        () => lost,
      )
      .finally(() => {
        pendingCheck = null;
      });
    return pendingCheck;
  }

  const status: SessionStatus = {
    isLost: () => lost,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    status,
    recordSuccess(isSessionCheck: boolean): void {
      if (isSessionCheck) hadSession = true;
    },
    /** A desktop or headless host can establish a new session with its bootstrap secret. */
    recordEstablished(): void {
      hadSession = true;
      if (!lost) return;
      lost = false;
      for (const listener of [...listeners]) listener();
    },
    /** Resolves true when a failed response shows that this tab's session is gone. */
    async explainFailure(isSessionCheck: boolean, responseStatus: number): Promise<boolean> {
      if (responseStatus !== 401 || !hadSession) return false;
      if (isSessionCheck) {
        markLost();
        return true;
      }
      return lost || confirmLost();
    },
  };
}
