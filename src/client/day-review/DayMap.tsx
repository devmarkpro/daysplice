import { useMemo, type RefObject } from "react";
import type { EditedTimelineSpanV1 } from "../../contracts/index.ts";
import { dayOverview, matchesOrganizationFilter, type TimelineOrganizationFilter } from "../../domain/index.ts";
import { toolIdentity } from "./toolIdentity.ts";
import styles from "./DayReview.module.css";

function segmentColor(span: EditedTimelineSpanV1) {
  if (span.kind === "active") return toolIdentity(span.site ?? span.app, span.site !== undefined).tone;
  if (span.kind === "manual-entry") return "var(--ds-accent-apricot)";
  return "var(--ds-edge-strong)";
}

export function DayMap({ spans, zone, filter, panel }: {
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly zone: string;
  readonly filter: TimelineOrganizationFilter;
  readonly panel: RefObject<HTMLElement | null>;
}) {
  const overview = useMemo(() => dayOverview(spans, zone), [spans, zone]);
  if (!overview) return null;
  const { ticks, segments, indexAt } = overview;

  function jump(fraction: number) {
    const rows = panel.current?.querySelectorAll<HTMLElement>(`.${styles.timelineRow}`);
    const row = rows?.[indexAt(fraction)];
    row?.scrollIntoView({ block: "center", inline: "nearest" });
    (row?.querySelector("button") ?? row)?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.dayMap} role="group" aria-label="Jump to time">
      <svg viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
        {segments.map(({ span, from, to }, index) => {
          const active = span.kind === "active" || span.kind === "manual-entry";
          return (
            <rect
              key={index}
              x={1000 * from}
              width={1000 * (to - from)}
              y={active ? 0 : 9}
              height={active ? 24 : 6}
              fill={segmentColor(span)}
              opacity={active && !matchesOrganizationFilter(span, filter) ? 0.25 : 1}
            />
          );
        })}
      </svg>
      {ticks.map((time, i) => {
        return (
          <button key={i} type="button" aria-label={`Jump to ${time}`} title={`Jump to ${time}`}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const offset = event.detail === 0 ? 0 : (event.clientX - box.left) / box.width;
              jump((i + offset) / ticks.length);
            }}>
            <span>
              {time.slice(0, 5)}
              {time.includes("(") && <small>{time.slice(time.indexOf("("))}</small>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
