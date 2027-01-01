import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { DayReviewIcon } from "./Icons.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import type { TimelineRangeView } from "./useDayReview.ts";
import styles from "./DayReview.module.css";

const phoneQuery = "(max-width: 760px)";
export function usePhoneNavigation() {
  const [phone, setPhone] = useState(() => window.matchMedia?.(phoneQuery).matches ?? false);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(phoneQuery);
    if (!media) return;
    function resize(event: MediaQueryListEvent) {
      setPhone(event.matches);
      setMoreOpen(false);
    }
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  return { phone, moreOpen, setMoreOpen };
}

const ranges = {
  day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year", custom: "Custom", reports: "Reports",
} as const;
const longer = ["month", "quarter", "year", "custom"] as const;

interface NavigationProps {
  readonly phone: boolean;
  readonly current: TimelineRangeView;
  readonly onRange: (range: TimelineRangeView) => void;
  readonly moreRef: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  readonly onOpen: (next: boolean) => void;
  readonly tools: ReactNode;
  readonly device: ReactNode;
  readonly pending: number;
}

export function CalendarNavigation({ phone, current, onRange, moreRef, open, onOpen, tools, device, pending }: NavigationProps) {
  function rangeButton(range: TimelineRangeView) {
    return (
      <button key={range} type="button" aria-pressed={current === range} onClick={() => {
        onOpen(false);
        onRange(range);
      }}>
        {(range === "day" || range === "week" || range === "reports") && <DayReviewIcon name={range} />}
        {ranges[range]}
      </button>
    );
  }
  return (
    <>
      <div className={styles.navigation} role="group" aria-label="Calendar range">
        {rangeButton("day")}
        {rangeButton("week")}
        {!phone && longer.map(rangeButton)}
        {rangeButton("reports")}
        {phone && (
          <button ref={moreRef} type="button" aria-haspopup="dialog" aria-expanded={open}
            aria-current={longer.some((range) => range === current) ? "true" : undefined}
            aria-label={pending > 0 ? `More (${pending} pending approvals)` : "More"}
            onClick={() => onOpen(true)}>
            <DayReviewIcon name="layers" />More{pending > 0 && ` (${pending})`}
          </button>
        )}
      </div>
      {!phone && tools}
      {phone && open && (
        <WorkspaceDialog compact label="More views and tools" onDismiss={() => onOpen(false)}>
          <div className={styles.moreOptions}>
            <div className={styles.viewControls}>
              <h2>More views and tools</h2>
              <button className={styles.toolButton} type="button" onClick={() => onOpen(false)}>Close</button>
            </div>
            <div className={styles.modeSwitch} role="group" aria-label="Longer ranges">{longer.map(rangeButton)}</div>
            {device}
            {tools}
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
