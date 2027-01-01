import { useEffect, useRef, useState } from "react";
import { DayReviewIcon } from "./Icons.tsx";
import styles from "./DayReview.module.css";

/**
 * Shown once the local service no longer knows this tab's session, usually after a restart.
 * Only a top-level page load issues a new session, so the one useful action is a reload.
 */
export function SessionRestartNotice({
  hasUnsavedChanges,
  reload = () => window.location.reload(),
}: {
  readonly hasUnsavedChanges: () => boolean;
  readonly reload?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const answered = useRef(false);
  // The safe choice takes focus, as in the discard dialogs, and focus returns to Reload on cancel.
  useEffect(() => {
    if (confirming) {
      answered.current = true;
      keepEditingRef.current?.focus();
    } else if (answered.current) {
      reloadRef.current?.focus();
    }
  }, [confirming]);
  return (
    <div className={styles.sessionNotice} role="alert" data-testid="session-restart-notice">
      <span className={styles.sessionNoticeIcon}>
        <DayReviewIcon name="alert" />
      </span>
      <div className={styles.sessionNoticeText}>
        <strong>Daysplice restarted</strong>
        <span>
          Reload this tab to keep editing. Until then, edits, settings and agent approvals can’t be
          saved, but your activity and reports stay readable.
        </span>
        {confirming && <span>Reloading discards your unsaved changes. Copy anything you want to keep first.</span>}
      </div>
      <div className={styles.sessionNoticeActions}>
        {confirming ? (
          <>
            <button type="button" className={styles.primaryButton} onClick={reload}>
              Reload anyway
            </button>
            <button
              type="button"
              ref={keepEditingRef}
              className={styles.secondaryButton}
              onClick={() => setConfirming(false)}
            >
              Keep editing
            </button>
          </>
        ) : (
          <button
            type="button"
            ref={reloadRef}
            className={styles.primaryButton}
            onClick={() => (hasUnsavedChanges() ? setConfirming(true) : reload())}
          >
            Reload
          </button>
        )}
      </div>
    </div>
  );
}
