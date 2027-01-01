import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./DayReview.module.css";

export function WorkspaceDialog({ label, children, onDismiss, busy = false, compact = false, wide = false, sheet = false }: {
  readonly label: string;
  readonly children: ReactNode;
  readonly onDismiss: () => void;
  readonly busy?: boolean;
  readonly compact?: boolean;
  readonly wide?: boolean;
  readonly sheet?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !busy) return;
    // A disabled submit button can drop focus onto the document. A repeated
    // native close request is not always cancelable, so stop it at the source.
    dialog.setAttribute("closedby", "none");
    function holdEscape(event: KeyboardEvent) {
      if (event.key === "Escape") event.preventDefault();
    }
    const owner = dialog.ownerDocument;
    owner.addEventListener("keydown", holdEscape, true);
    return () => {
      owner.removeEventListener("keydown", holdEscape, true);
      dialog.removeAttribute("closedby");
    };
  }, [busy]);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      data-compact={compact}
      data-wide={wide}
      data-sheet={sheet}
      aria-label={label}
      onCancel={(event) => {
        // React bubbles the inner confirmation's cancel to the editor.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
