/** Tells the UI when the local service no longer knows this tab's session, usually because it restarted. */
export interface SessionStatus {
  isLost(): boolean;
  subscribe(listener: () => void): () => void;
}

export const SESSION_LOST_MESSAGE = "Daysplice restarted. Reload this tab to continue.";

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
        // A failed check means the service is unreachable, which is a different problem.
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
