import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./DayReview.module.css";

export function WorkspaceDialog({ label, children, onDismiss, busy = false, compact = false }: {
  readonly label: string;
  readonly children: ReactNode;
  readonly onDismiss: () => void;
  readonly busy?: boolean;
  readonly compact?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      data-compact={compact}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
