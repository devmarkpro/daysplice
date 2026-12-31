import { createContext, useContext } from "react";
import type { ReportSourceIntervalV1 } from "../../contracts/index.ts";
import styles from "./ReportsWorkspace.module.css";

export const ReportEditContext = createContext<{
  readonly busy: boolean;
  readonly open: (interval: ReportSourceIntervalV1, trigger: HTMLButtonElement) => void;
} | null>(null);

export function ReportEditButton({
  interval,
  scope,
}: {
  readonly interval: ReportSourceIntervalV1 | undefined;
  readonly scope: string;
}) {
  const editor = useContext(ReportEditContext);
  if (!editor || !interval) return null;
  return (
    <button
      type="button"
      className={styles.compactButton}
      aria-haspopup="dialog"
      data-edit-scope={scope}
      data-edit-date={interval.localDate}
      data-edit-start={interval.start}
      data-edit-entry={interval.entryId ?? undefined}
      aria-description={interval.label}
      disabled={editor.busy}
      onClick={(event) => editor.open(interval, event.currentTarget)}
    >
      Edit
    </button>
  );
}
