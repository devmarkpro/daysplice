import { useState } from "react";
import styles from "./DayReview.module.css";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";

export function DiscardDialog({ message, keep, discard }: {
  readonly message: string;
  readonly keep: () => void;
  readonly discard: () => void;
}) {
  return (
    <WorkspaceDialog compact label="Discard changes?" onDismiss={keep}>
      <div className={styles.appearance}>
        <h2 className={styles.editorTitle}>Discard changes?</h2>
        <p className={styles.editorSubtitle}>{message}</p>
        <div className={styles.editorActions}>
          <button type="button" className={styles.primaryButton} onClick={keep}>Keep editing</button>
          <button type="button" className={styles.secondaryButton} onClick={discard}>Discard changes</button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}

export function useToolDismiss(dirty: boolean, saving: boolean, close: () => void) {
  const [confirm, setConfirm] = useState(false);
  function requestClose() {
    if (saving) return;
    if (dirty) setConfirm(true);
    else close();
  }
  const confirmation = confirm && (
    <DiscardDialog message="Your unsaved changes will be lost. Saved changes will stay in place."
      keep={() => setConfirm(false)} discard={() => {
        setConfirm(false);
        close();
      }} />
  );
  return { requestClose, confirmation };
}
