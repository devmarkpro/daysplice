import { createPortal } from "react-dom";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { CategoryV1, EditedTimelineSpanV1 } from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalDateTimePreview,
  formatLocalTimeInTimeZone,
  formatShortLocalDateLabel,
  getSpanOrganization,
  getTimelineSpanSelectionKey,
  hasActiveOrganizationFilter,
  isWatcherSeam,
  matchesOrganizationFilter,
  reviewLabel,
  reviewSessions,
  reviewWeek,
  type EditedTimelineSpan,
  type ReviewMember,
  type TimelineOrganizationFilter,
  type WeeklyTimelineSliceResult,
} from "../../domain/index.ts";
import { DayReviewIcon } from "./Icons.tsx";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { toMinimalSourceAnchors, type TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import { toolIdentity } from "./toolIdentity.ts";
import type { SelectedIntervalRef, WeekScrollPosition } from "./WeekTimelineGrid.tsx";
import styles from "./DayReview.module.css";
import css from "./SessionReview.module.css";

interface SharedProps {
  spans: readonly EditedTimelineSpanV1[];
  zone: string;
  filter: TimelineOrganizationFilter;
  categories: readonly CategoryV1[];
  colorBy: "tool" | "category";
  handlers: TimelineCardEditHandlers | undefined;
  onInspect: (target: SelectedIntervalRef) => void;
}
type Group = ReturnType<typeof reviewSessions>[number];
function tone(span: EditedTimelineSpan, props: SharedProps) {
  if (props.colorBy === "category") {
    const category = props.categories.find((item) => item.id === getSpanOrganization(span).categoryId);
    return category ? getOrganizationToneVar(category.color) : "var(--ds-category-unassigned)";
  }
  return span.kind === "active"
    ? toolIdentity(reviewLabel(span), !!span.site).tone
    : "var(--ds-accent-apricot)";
}
function time(iso: string, zone: string, date: string, milliseconds = false) {
  return formatLocalDateTimePreview(iso, zone, date, { milliseconds });
}
function memberTime({ span, localDate }: ReviewMember, zone: string) {
  return `${time(span.start, zone, localDate, span.durationMs < 1000)} – ${time(span.end, zone, localDate, span.durationMs < 1000)}`;
}

const pageSize = 16;
function Members({ members, props }: { members: readonly ReviewMember[]; props: SharedProps }) {
  const [offset, setOffset] = useState(0);
  const { spans, zone, handlers, onInspect } = props;
  const originals = useMemo(
    () => new Map(spans.map((span) => [getTimelineSpanSelectionKey(span), span])),
    [spans],
  );
  const visible = members.filter((item) => !isWatcherSeam(item.span));
  const seams = members.length - visible.length;
  const first = Math.min(offset, Math.floor(Math.max(0, visible.length - 1) / pageSize) * pageSize);
  return (
    <div className={css.details} role="region" aria-label="Interval details">
      {seams > 0 && (
        <p>
          {seams} one-millisecond {seams === 1 ? "gap" : "gaps"} excluded from active time. See Intervals
          for raw evidence.
        </p>
      )}
      {visible.length > pageSize && (
        <div className={css.pagination}>
          <span aria-live="polite">
            {first + 1}–{Math.min(visible.length, first + pageSize)} of {visible.length}
          </span>
          <button
            type="button"
            aria-disabled={!first}
            onClick={() => {
              if (first) setOffset(first - pageSize);
            }}
          >
            Previous
          </button>
          <button
            type="button"
            aria-disabled={first + pageSize >= visible.length}
            onClick={() => {
              if (first + pageSize < visible.length) setOffset(first + pageSize);
            }}
          >
            Next
          </button>
        </div>
      )}
      {visible.slice(first, first + pageSize).map((item) => {
        const { span, selectionKey, localDate } = item;
        const original = originals.get(item.continuationGroupId);
        const entry =
          span.kind === "manual-entry"
            ? handlers?.savedEntries.find((e) => e.id === span.entryId)
            : undefined;
        const label = reviewLabel(span);
        const range = memberTime(item, zone);
        return (
          <div
            className={css.member}
            key={`${selectionKey}:${span.start}`}
            role="group"
            aria-label={`${label} ${range}`}
            data-muted={!matchesOrganizationFilter(span, props.filter)}
          >
            <span className={css.memberLabel}>
              <strong>{label}</strong>
              <small>
                {range} · {formatDurationMs(span.durationMs)}
              </small>
            </span>
            {handlers && (entry || original?.kind === "active") && (
              <button
                type="button"
                data-edit-start={span.start}
                data-edit-entry={entry?.id}
                data-edit-date={localDate}
                data-edit-scope="sessions"
                disabled={handlers.isMutating}
                aria-haspopup="dialog"
                onClick={(event) => {
                  if (entry)
                    handlers.onEditEntry(event.currentTarget, entry, { hideNoteUntilRevealed: true });
                  else if (original?.kind === "active")
                    handlers.onCorrectCaptured(event.currentTarget, {
                      originLabel: `Captured ${label}`,
                      suggestedLabel: label,
                      anchorStart: original.start,
                      anchorEnd: original.end,
                      sourceAnchors: toMinimalSourceAnchors(original.sources),
                      projectId: original.projectId ?? null,
                      categoryId: original.categoryId ?? null,
                    });
                }}
              >
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onInspect({ localDate, selectionKey, continuationGroupId: item.continuationGroupId })
              }
            >
              Inspect
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Chapter({
  group,
  props,
  open,
  toggle,
}: {
  group: Group;
  props: SharedProps;
  open: boolean;
  toggle: () => void;
}) {
  const first = group.members.find((item) => !isWatcherSeam(item.span)) ?? group.members[0];
  const last = group.members.at(-1);
  if (!first || !last) return null;
  const ranked = props.colorBy === "category" ? group.categories : group.tools;
  const primary = ranked[0]?.span ?? first.span;
  const title = reviewLabel(primary);
  const category = props.categories.find((item) => item.id === getSpanOrganization(primary).categoryId);
  const active = group.totals.active > 0;
  const icon =
    primary.kind === "active" ? toolIdentity(title, !!primary.site).icon : active ? "manual" : "clock";
  const filtered = hasActiveOrganizationFilter(props.filter);
  const label = props.colorBy === "category" && active ? (category?.name ?? "Unassigned") : title;
  const tools = group.tools.slice(0, 3).map((item) => reviewLabel(item.span));
  const rest = group.tools.length - tools.length;
  const startLabel = formatLocalTimeInTimeZone(first.span.start, props.zone);
  const endLabel = formatLocalTimeInTimeZone(last.span.end, props.zone, {
    isRangeEnd: true,
    rangeEndIso: props.spans.at(-1)?.end ?? last.span.end,
  });
  return (
    <li
      data-story-end={group.first + group.members.length}
      className={css.chapter}
      data-active={active}
      data-muted={filtered && !group.totals.matching}
      style={{ "--tone": active ? tone(primary, props) : "var(--ds-text-secondary)" } as CSSProperties}
    >
      <button type="button" className={css.summary} aria-expanded={open} onClick={toggle}>
        <span className={css.time}>
          {startLabel}
          {startLabel !== endLabel && <small>{endLabel}</small>}
        </span>
        <span className={css.icon}>
          <DayReviewIcon name={icon} />
        </span>
        <span className={css.main}>
          <strong>{label}</strong>
          {active && (
            <small>
              {(props.colorBy === "category" ? tools : tools.slice(1)).map((name) => `${name} · `)}
              {rest > 0 ? `+${rest} more · ` : ""}
              {group.captures
                ? `${group.captures} ${group.captures === 1 ? "capture" : "captures"}`
                : "Saved entry"}
              {group.totals.unknown > 0 ? ` · ${formatDurationMs(group.totals.unknown)} unknown` : ""}
            </small>
          )}
          {ranked.length > 1 && (
            <span className={css.mix} aria-hidden="true">
              {ranked.slice(0, 5).map(({ span, ms }) => (
                <i
                  key={
                    props.colorBy === "category"
                      ? (getSpanOrganization(span).categoryId ?? "none")
                      : reviewLabel(span)
                  }
                  style={{ width: `${(100 * ms) / group.totals.active}%`, background: tone(span, props) }}
                />
              ))}
            </span>
          )}
        </span>
        <span className={css.duration}>
          {formatDurationMs(group.totals.active || first.span.durationMs)}
          {active && (
            <small>{filtered ? `${formatDurationMs(group.totals.matching)} matched` : "active"}</small>
          )}
        </span>
        <DayReviewIcon name={open ? "up" : "down"} />
      </button>
      {open && <Members members={group.members} props={props} />}
    </li>
  );
}

export function DaySessions(
  props: SharedProps & {
    date: string;
    anchor: string | null;
    onAnchor: (value: string | null) => void;
    scrollRef: RefObject<{ page: boolean; top: number } | null>;
    onScrollPosition: (top: number) => void;
  },
) {
  const { spans, date, filter, scrollRef } = props;
  const groups = useMemo(() => reviewSessions(spans, date, filter), [spans, date, filter]);
  const { anchor, onAnchor } = props;
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    const pos = scrollRef.current;
    if (!el || !pos) return;
    if (pos.page) {
      window.scrollTo(0, pos.top);
    } else el.scrollTop = pos.top;
  }, [scrollRef]);
  return (
    <div
      ref={viewport}
      role="region"
      aria-label="Day sessions"
      className={styles.timelineViewport}
      onScroll={(e) => {
        props.onScrollPosition(e.currentTarget.scrollTop);
      }}
    >
      <div className={css.heading}>
        <strong>{groups.filter((group) => group.totals.active > 0).length} work sessions</strong>
        <span>{spans.length} intervals · breaks kept separate</span>
      </div>
      <ol className={css.feed}>
        {groups.map((group) => {
          const start = spans[group.first]?.start;
          const last = group.members.at(-1)?.span.end;
          if (!start || !last) return null;
          const open = anchor !== null && anchor >= start && anchor < last;
          return (
            <Chapter
              key={start}
              group={group}
              props={props}
              open={open}
              toggle={() => onAnchor(open ? null : start)}
            />
          );
        })}
      </ol>
    </div>
  );
}

type WeekProps = SharedProps & {
  inspectorHost: HTMLElement | null;
  selectedDate: string | null;
  week: WeeklyTimelineSliceResult;
  basis: "observed" | "edited";
  today: string | null;
  onDate: (date: string) => void;
  scrollRef: RefObject<WeekScrollPosition | null>;
  onScrollPosition: (position: WeekScrollPosition) => void;
};
export function WeekOverview(props: WeekProps) {
  const { week, basis, filter, zone, scrollRef } = props;
  const grid = useMemo(() => reviewWeek(week, basis, filter), [week, basis, filter]);
  const [full, setFull] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const active = grid.cells.find((cell) => cell.key === key);
  const ranked = (cell: (typeof grid.cells)[number]) =>
    props.colorBy === "category" ? cell.categories : cell.tools;
  const opener = useRef<HTMLButtonElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (key) close.current?.focus();
  }, [key]);
  const slots = grid.slots.filter(
    (slot) => full || (slot.slotIndex >= grid.first && slot.slotIndex <= grid.last),
  );
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (scrollRef.current) {
      el.scrollTop = scrollRef.current.top;
      el.scrollLeft = scrollRef.current.left;
    } else {
      const first =
        el.querySelector<HTMLElement>('button[data-selected-date="true"][data-active="true"]') ??
        el.querySelector<HTMLElement>('button[data-active="true"]');
      if (first) {
        const rect = first.getBoundingClientRect();
        const container = el.getBoundingClientRect();
        el.scrollTop = Math.max(0, rect.top - container.top - 100);
        if (rect.right > container.right) el.scrollLeft = rect.left - container.left - 100;
      }
    }
  }, [scrollRef]);
  const drawer = active && (
    <div className={props.inspectorHost ? `${styles.weekInspector} ${css.rail}` : css.drawer} key={active.key}>
      <div className={css.heading}>
        <strong>
          {formatShortLocalDateLabel(active.date, zone)} · {active.range}
        </strong>
        <button
          type="button"
          ref={close}
          onClick={() => {
            setKey(null);
            opener.current?.focus();
          }}
        >
          Close details
        </button>
      </div>
      <p>
        {formatDurationMs(active.totals.active)} active · {formatDurationMs(active.totals.idle)} idle ·{" "}
        {formatDurationMs(active.totals.unknown)} unknown. Edits apply to the full interval.
      </p>
      <Members members={active.members} props={props} />
    </div>
  );
  return (
    <div className={css.week}>
      <div className={css.heading}>
        <strong>Week at a glance</strong>
        <button type="button" aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? "Fit active hours" : "Show 24 hours"}
        </button>
      </div>
      <div
        className={css.viewport}
        ref={viewport}
        role="region"
        aria-label="Week overview"
        onScroll={(e) => {
          props.onScrollPosition({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft });
        }}
      >
        <table className={css.grid} aria-label="Activity by day and half hour">
          <thead>
            <tr>
              <th scope="col" className={css.corner}>
                30m
              </th>
              {week.days.map((day) => {
                const total = basis === "edited" ? day.editedTotals : day.observedTotals;
                const empty = !(basis === "edited" ? day.editedSpans : day.observedSpans).length;
                return (
                  <th key={day.localDate} scope="col">
                    <button
                      className={css.date}
                      aria-pressed={props.selectedDate === day.localDate}
                      type="button"
                      onClick={() => {
                        setKey(null);
                        props.onDate(day.localDate);
                      }}
                    >
                      {formatShortLocalDateLabel(day.localDate, zone)}
                      <small>
                        {empty
                          ? props.today && day.localDate > props.today
                            ? "Upcoming"
                            : "No data"
                          : formatDurationMs(total.activeMs)}
                      </small>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slot.slotIndex}>
                <th scope="row" className={css.tick}>
                  {slot.startLabel}
                </th>
                {week.days.map((day, dayIndex) => {
                  const cell = grid.cells[dayIndex * grid.slots.length + slot.slotIndex];
                  if (!cell) return <td key={day.localDate} />;
                  const lead = ranked(cell)[0]?.span;
                  const category =
                    lead && props.categories.find((c) => c.id === getSpanOrganization(lead).categoryId);
                  const text = lead
                    ? props.colorBy === "category"
                      ? (category?.name ?? "Unassigned")
                      : reviewLabel(lead)
                    : cell.totals.idle
                      ? "Idle"
                      : cell.totals.hidden
                        ? "Hidden"
                        : cell.totals.unknown
                          ? "Unknown"
                          : cell.skipped
                            ? "Skipped"
                            : "";
                  const muted = hasActiveOrganizationFilter(filter) && !cell.totals.matching;
                  const style = {
                    "--tone": lead ? tone(lead, props) : "var(--ds-text-secondary)",
                    "--share": `${cell.capacity ? (100 * cell.totals.active) / cell.capacity : 0}%`,
                  } as CSSProperties;
                  if (!cell.members.length)
                    return (
                      <td className={css.blank} key={cell.key} style={style}>
                        {text}
                      </td>
                    );
                  return (
                    <td key={cell.key}>
                      <button
                        type="button"
                        className={css.cell}
                        style={style}
                        data-muted={muted}
                        data-selected-date={day.localDate === props.selectedDate}
                        data-active={!!lead}
                        aria-pressed={key === cell.key}
                        aria-label={`${formatShortLocalDateLabel(cell.date, zone)} ${cell.range}, ${text}, ${formatDurationMs(cell.totals.active)} active${cell.repeated ? ", repeated hour" : ""}`}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          props.onDate(cell.date);
                          setKey(key === cell.key ? null : cell.key);
                        }}
                      >
                        <strong>{text}</strong>
                        <small>
                          {lead ? formatDurationMs(cell.totals.active) : ""}
                          {ranked(cell).length > 1 ? ` · +${ranked(cell).length - 1}` : ""}
                          {cell.repeated ? " · ×2" : ""}
                        </small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.inspectorHost ? createPortal(drawer, props.inspectorHost) : drawer}
    </div>
  );
}
