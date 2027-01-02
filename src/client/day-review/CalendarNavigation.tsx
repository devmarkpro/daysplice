import { isToolView } from "./workspaceRoute.ts";
import { usePhoneLayout } from "../ui/usePhoneLayout.ts";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { DayReviewIcon } from "./Icons.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import type { TimelineRangeView } from "./useDayReview.ts";
import styles from "./DayReview.module.css";

export function usePhoneNavigation() {
  const phone = usePhoneLayout();
  const [moreOpen, setMoreOpen] = useState(false);
  if (!phone && moreOpen) setMoreOpen(false);
  return { phone, moreOpen, setMoreOpen };
}

const ranges = {
  day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year", custom: "Custom", reports: "Reports", organize: "Organize", settings: "Settings",
} as const;
const longer = ["month", "quarter", "year", "custom"] as const;

interface RangeProps {
  readonly current: TimelineRangeView;
  readonly onRange: (range: TimelineRangeView) => void;
}

export function RangePicker({ current, onRange }: RangeProps) {
  return (
    <div className={styles.modeSwitch} role="group" aria-label={current === "reports" ? "Open in Review" : "Calendar range"}>
      {current === "reports" && <span className={styles.rangeHint}>Open in Review</span>}
      {(["day", "week", ...longer] as const).map((range) => (
        <button key={range} type="button" aria-pressed={current === range} onClick={() => onRange(range)}>
          {ranges[range]}
        </button>
      ))}
    </div>
  );
}

interface NavigationProps extends RangeProps {
  readonly phone: boolean;
  readonly moreRef: RefObject<HTMLButtonElement | null>;
  readonly open: boolean;
  readonly onOpen: (next: boolean) => void;
  readonly tools: ReactNode;
  readonly device: ReactNode;
  readonly pending: number;
  readonly returnView?: TimelineRangeView;
}

export function CalendarNavigation({ phone, current, onRange, moreRef, open, onOpen, tools, device, pending, returnView }: NavigationProps) {
  const initialReview = returnView && returnView !== "reports" && !isToolView(returnView) ? returnView : "day";
  const previousReview = useRef<TimelineRangeView>(initialReview);
  useEffect(() => {
    if (current !== "reports" && !isToolView(current)) previousReview.current = current;
    else if (returnView && returnView !== "reports" && !isToolView(returnView)) previousReview.current = returnView;
  }, [current, returnView]);

  function rangeButton(range: TimelineRangeView) {
    return (
      <button key={range} type="button" aria-pressed={current === range} onClick={() => {
        onOpen(false);
        onRange(range);
      }}>
        {(range === "day" || range === "week" || range === "reports") && <DayReviewIcon name={range} />}
        {range === "organize" && <DayReviewIcon name="sparkle" />}
        {ranges[range]}
      </button>
    );
  }
  return (
    <>
      <div className={styles.navigation} role="group" aria-label={phone ? "Calendar range" : "Workspace"}>
        {phone ? <>{rangeButton("day")}{rangeButton("week")}</> : (
          <button type="button" aria-pressed={current !== "reports" && !isToolView(current)} onClick={() => onRange(previousReview.current)}>
            <DayReviewIcon name="day" />Review
          </button>
        )}
        {rangeButton("reports")}
        {rangeButton("organize")}
        {phone && (
          <button ref={moreRef} type="button" aria-haspopup="dialog" aria-expanded={open}
            aria-current={current === "settings" || longer.some((range) => range === current) ? "true" : undefined}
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
