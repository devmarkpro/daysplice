import { memo, useEffect, useMemo, useRef, type RefObject } from "react";
import type { CategoryV1, EditedTimelineSpanV1 } from "../../contracts/index.ts";
import {
  dayOverview,
  reviewSessions,
  formatLocalDateInTimeZone,
  getSpanOrganization,
  getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey,
  matchesOrganizationFilter,
  type EditedTimelineSpan,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { toolIdentity } from "./toolIdentity.ts";
import styles from "./DayReview.module.css";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

export const DayMap = memo(function DayMap({
  grouped,
  spans,
  zone,
  filter,
  panel,
  colorBy,
  categories,
  selectedKey,
  onJump,
}: {
  readonly selectedKey?: string | undefined;
  readonly onJump?: (selection: SelectedIntervalRef) => void;
  readonly grouped?: boolean;
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly zone: string;
  readonly filter: TimelineOrganizationFilter;
  readonly panel: RefObject<HTMLElement | null>;
  readonly colorBy: "category" | "tool";
  readonly categories: readonly CategoryV1[];
}) {
  const overview = useMemo(() => dayOverview(spans, zone), [spans, zone]);
  const colors = useMemo(
    () => new Map(categories.map((item) => [item.id, getOrganizationToneVar(item.color)])),
    [categories],
  );
  const bands = useMemo(() => {
    const first = spans[0];
    if (!overview || !first || !grouped) return overview?.segments ?? [];
    const date = formatLocalDateInTimeZone(Date.parse(first.start), zone);
    return reviewSessions(spans, date, filter).map((group) => {
      const from = overview.segments[group.first];
      const to = overview.segments[group.first + group.members.length - 1];
      const span = (colorBy === "category" ? group.categories : group.tools)[0]?.span ?? from?.span;
      return {
        span: span ?? first,
        match: group.totals.matching > 0,
        from: from?.from ?? 0,
        to: to?.to ?? 0,
      };
    });
  }, [overview, grouped, zone, spans, filter, colorBy]);
  const clearMarker = useRef<(() => void) | null>(null);
  useEffect(() => () => clearMarker.current?.(), [overview]);

  function segmentColor(span: EditedTimelineSpan) {
    if (span.kind !== "active" && span.kind !== "manual-entry") return "var(--ds-edge-strong)";
    if (colorBy === "category") {
      return colors.get(getSpanOrganization(span).categoryId ?? "") ?? "var(--ds-category-unassigned)";
    }
    return span.kind === "active"
      ? toolIdentity(span.site ?? span.app, span.site !== undefined).tone
      : "var(--ds-accent-apricot)";
  }

  if (!overview) return null;
  const { ticks, indexAt, instantAt } = overview;
  const selection = selectedKey && overview.segments.find(({ span }) => getTimelineSpanSelectionKey(span) === selectedKey);

  function jump(fraction: number) {
    const rows = panel.current?.querySelectorAll<HTMLElement>(`.${styles.timelineRow}`);
    const index = indexAt(fraction);
    const chapters = Array.from(
      panel.current?.querySelectorAll<HTMLElement>("[data-story-end]") ?? [],
    );
    const targetMs = instantAt(fraction);
    const chapter =
      chapters.find((el) => {
        const endMs = Number(el.dataset["storyEndMs"]);
        return Number.isFinite(endMs) ? endMs > targetMs : Number(el.dataset["storyEnd"]) > index;
      }) ?? chapters.at(-1);
    const row = rows?.[index] ?? chapter;
    if (!row) return;
    const span = spans[index];
    if (span && Date.parse(span.start) <= targetMs && targetMs < Date.parse(span.end)) {
      const selectionKey = getTimelineSpanSelectionKey(span);
      onJump?.({ selectionKey, continuationGroupId: getTimelineSpanContinuationGroupId(span), localDate: formatLocalDateInTimeZone(targetMs, zone) });
    }
    clearMarker.current?.();
    row.dataset["landed"] = "true";
    const timer = window.setTimeout(() => delete row.dataset["landed"], 1800);
    clearMarker.current = () => {
      window.clearTimeout(timer);
      delete row.dataset["landed"];
    };
    row.scrollIntoView({ block: "center", inline: "nearest" });
    (row.querySelector("button") ?? row)?.focus({ preventScroll: true });
  }

  return (
    <div
      className={styles.dayMap}
      role="group"
      aria-label="Jump to time"
      // Ticks are wider or narrower across a daylight-saving change, so each column follows its real length.
      style={{ gridTemplateColumns: ticks.map(({ from, to }) => `minmax(0, ${(to - from) * ticks.length}fr)`).join(" ") }}
    >
      <svg viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
        {bands.map((band, index) => {
          const { span, from, to } = band;
          const match = "match" in band ? band.match : matchesOrganizationFilter(span, filter);
          const active = span.kind === "active" || span.kind === "manual-entry";
          return (
            <rect
              key={index}
              x={1000 * from}
              width={1000 * (to - from)}
              stroke="var(--ds-surface-slate)"
              strokeWidth={Math.min(1.5, (to - from) * 250)}
              y={active ? 0 : 9}
              height={active ? 24 : 6}
              fill={segmentColor(span)}
              opacity={active && !match ? 0.25 : 1}
            />
          );
        })}
        {selection && <rect x={selection.from * 1000} width={Math.max(2, (selection.to - selection.from) * 1000)}
          data-testid="selected-time-mark" y={1} height={22} fill="none" stroke="var(--ds-text-primary)"
          strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      </svg>
      {ticks.map(({ label, from, to }) => {
        return (
          <button
            key={from}
            type="button"
            aria-label={`Jump to ${label}`}
            title={`Jump to ${label}`}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const offset = event.detail === 0 ? 0 : (event.clientX - box.left) / box.width;
              jump(from + (to - from) * Math.max(0, Math.min(0.999, offset)));
            }}
          >
            <span>
              {label.slice(0, 5)}
              {label.includes("(") && <small>{label.slice(label.indexOf("("))}</small>}
            </span>
          </button>
        );
      })}
    </div>
  );
});
