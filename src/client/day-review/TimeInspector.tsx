import { memo, useContext, useMemo, useState, type SubmitEvent } from "react";
import {
  formatExactDurationMs, formatLocalDateTimePreview, formatShortLocalDateLabel, hasActiveOrganizationFilter,
  formatLocalWeekRangeLabel,
  inspectTime, lookupClock, zoomAround, type InspectionWindow, type LocalDayRange,
} from "../../domain/index.ts";
import { DayReviewIcon } from "./Icons.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { AppearanceContext } from "../appearance/appearance.ts";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { WatcherReport } from "./WatcherReport.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import { ReviewQueue } from "./ReviewQueue.tsx";
import { buildAgenda, type AgendaDay, type AgendaItem, type AgendaSource } from "./timeAgenda.ts";
import { toolIdentity } from "./toolIdentity.ts";
import styles from "./TimeInspector.module.css";
import shared from "./DayReview.module.css";
import segments from "../ui/SegmentedControl.module.css";

const pageSize = 8;
const duration = formatExactDurationMs;

function timeLabel(day: LocalDayRange, ms: number) {
  return formatLocalDateTimePreview(new Date(ms).toISOString(), day.reportingTimeZone, day.localDate, {
    isRangeEnd: true, rangeEndIso: day.end, milliseconds: ms % 1000 !== 0,
  });
}

function useTone(source: AgendaSource) {
  const { preference } = useContext(AppearanceContext);
  const { categories } = "timeline" in source ? source.timeline : source.report;
  return useMemo(() => {
    const colors = new Map(categories?.map((category) => [category.id, getOrganizationToneVar(category.color)]));
    return (item: AgendaItem) => {
      if (item.kind !== "active" && item.kind !== "manual-entry") return "var(--ds-edge-strong)";
      if (preference.colorBy === "category") return colors.get(item.categoryId ?? "") ?? "var(--ds-category-unassigned)";
      return item.kind === "active" ? toolIdentity(item.label, item.site).tone : "var(--ds-accent-apricot)";
    };
  }, [categories, preference.colorBy]);
}

function useClock(day: LocalDayRange) {
  const [time, setTime] = useState("");
  const [occurrence, setOccurrence] = useState("");
  const lookup = useMemo(() => lookupClock(day.localDate, day.reportingTimeZone, time, occurrence),
    [day, time, occurrence]);
  return { ...lookup, time, occurrence, setOccurrence, change: (value: string) => {
    setTime(value);
    setOccurrence("");
  } };
}

function ClockField({ clock, label }: { readonly clock: ReturnType<typeof useClock>; readonly label: string }) {
  return (
    <div className={styles.clock}>
      <label>{label}
        <input type="time" step="1" value={clock.time} onChange={(event) => clock.change(event.target.value)} />
      </label>
      {clock.repeated && (
        <label>{label} occurrence
          <select value={clock.occurrence} onChange={(event) => clock.setOccurrence(event.target.value)}>
            <option value="">Choose occurrence</option>
            {clock.candidates.map((value, index) => (
              <option key={value} value={value}>{index === 0 ? "Earlier" : "Later"} ({value.slice(11, 16)} UTC)</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

interface SearchProps {
  readonly day: LocalDayRange;
  readonly onFind: (window: InspectionWindow, cursor: number | null) => void;
}

function TimeSearch({ day, onFind }: SearchProps) {
  const from = useClock(day);
  const to = useClock(day);
  const [error, setError] = useState("");
  function search(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const startMs = from.instantMs;
    const endMs = to.instantMs;
    if (!from.time) return setError("Enter a start time.");
    if (!from.valid || (to.time && !to.valid)) return setError("Enter a time as HH:MM or HH:MM:SS.");
    if (startMs === null || (to.time && endMs === null)) {
      const clock = startMs === null ? from : to;
      return setError(clock.repeated ? "Choose the earlier or later occurrence." : `${clock.time} does not exist on this date.`);
    }
    if (endMs !== null && endMs <= startMs) return setError("Choose an end after the start on this day.");
    setError("");
    if (endMs === null) onFind(zoomAround(day, startMs, 60), startMs);
    else onFind({ startMs, endMs }, null);
  }
  return (
    <form className={styles.search} onSubmit={search} onChange={() => setError("")}>
      <ClockField clock={from} label="Start time" />
      <ClockField clock={to} label="End (optional)" />
      <button className={shared.primaryButton} type="submit">Find</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

interface AgendaProps {
  readonly source: AgendaSource;
  readonly day: AgendaDay;
  readonly close: () => void;
}

function Selection({ source, item, close }: Pick<AgendaProps, "source" | "close"> & { readonly item: AgendaItem }) {
  const catalog = "report" in source ? source.report : source.timeline;
  const project = catalog.projects?.find((entry) => entry.id === item.projectId);
  const category = catalog.categories?.find((entry) => entry.id === item.categoryId);
  const revealLabel = "report" in source ? "Open in Day view" : "Show in timeline";
  function reveal() {
    close();
    if ("report" in source && item.reportInterval) source.onOpenDay(item.reportInterval);
    if ("timeline" in source && item.selection) source.onReveal(item.selection);
  }
  return (
    <div className={styles.selection}>
      <div>
        <strong className={styles.rowHeading}>
          {item.kind === "active" && (
            <ToolIcon label={item.label} kind={item.site ? "site" : "app"} size="compact" />
          )}
          {item.label}
        </strong>
        {(item.kind === "active" || item.kind === "manual-entry") && <div>
          {project?.name ?? "No project"} · {category?.name ?? "No category"}
        </div>}
      </div>
      {(item.selection || item.reportInterval) && <button type="button" className={shared.primaryButton} onClick={reveal}>
        {"week" in source && source.week ? "Show in grid" : revealLabel}
      </button>}
    </div>
  );
}

const Bands = memo(function Bands({ view, tone }: {
  readonly view: ReturnType<typeof inspectTime<AgendaItem>>;
  readonly tone: ReturnType<typeof useTone>;
}) {
  return (
    <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 1000 32">
      <defs>
        <pattern id="inspection-unknown" width="10" height="8" patternUnits="userSpaceOnUse">
          <path d="M0,8 10,0" stroke="var(--ds-text-secondary)" strokeWidth="2" />
        </pattern>
      </defs>
      {view.rows.map(({ item, left, width }) => (
        <rect key={item.key} x={left * 1000} width={width * 1000} y={item.kind === "idle" ? 14 : 0}
          height={item.kind === "idle" ? 4 : 32} fill={item.kind === "unknown" ? "url(#inspection-unknown)" : tone(item)}
          data-kind={item.kind} />
      ))}
    </svg>
  );
});

function Agenda({ source, day: { range, items }, close }: AgendaProps) {
  const tone = useTone(source);
  const original = "timeline" in source ? source.selected : null;
  const [cursor, setCursor] = useState(() => {
    const selected = original?.localDate === range.localDate && items.find((item) => item.key === original.selectionKey);
    return selected ? Date.parse(selected.start) : null;
  });
  const [bounds, setBounds] = useState<InspectionWindow>(range);
  const [page, setPage] = useState(0);
  const view = useMemo(() => inspectTime(items, bounds), [items, bounds]);
  const index = cursor === null ? -1 : view.at(cursor);
  const selected = view.rows[index];
  const lastPage = Math.max(0, Math.ceil(view.rows.length / pageSize) - 1);
  const offset = (index < 0 ? Math.min(page, lastPage) : Math.floor(index / pageSize)) * pageSize;
  const { active, idle, unknown, hidden } = view.totals;
  const label = (ms: number) => timeLabel(range, ms);
  function position(next: number | null) {
    setCursor(next);
    setPage(0);
  }
  function focusWindow(next: InspectionWindow, instant: number | null) {
    setBounds(next);
    position(instant);
  }
  function zoom(minutes: number) {
    const center = cursor ?? view.rows[offset]?.from ?? bounds.startMs;
    focusWindow(minutes ? zoomAround(range, center, minutes) : range, cursor);
  }
  return (
    <>
      <TimeSearch day={range} onFind={focusWindow} />
      <div className={styles.scales}>
        <strong>{label(bounds.startMs)} – {label(bounds.endMs)}</strong>
        <div role="group" aria-label="Time scale" className={segments.control}>
          {([0, 60, 15] as const).map((minutes) => <button key={minutes} type="button"
            aria-pressed={view.duration === (minutes ? minutes * 60_000 : range.durationMs)} onClick={() => zoom(minutes)}>
            {minutes ? `${minutes}m` : "Day"}
          </button>)}
        </div>
      </div>
      <div className={styles.ruler}>
        <Bands view={view} tone={tone} />
        <input type="range" aria-label="Inspect position" min={bounds.startMs} max={bounds.endMs - 1} step="1"
          value={cursor ?? bounds.startMs} aria-valuetext={cursor === null ? "No selection" : label(cursor)}
          onChange={(event) => position(event.target.valueAsNumber)} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const sign = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
            position(view.step(cursor ?? bounds.startMs, sign, event.shiftKey));
          }} />
        {cursor !== null && <span className={styles.pin} style={{ left: `${100 * view.fraction(cursor)}%` }} />}
      </div>
      <div className={styles.details} aria-live="polite">
        {cursor === null ? (
          <div className={styles.metrics}>
            <strong>{duration(active)} active</strong><span>{duration(idle)} idle</span><span>{duration(unknown)} unknown</span>
            {hidden > 0 && <span>{duration(hidden)} hidden</span>}
          </div>
        ) : (
          <>
            <div className={styles.scales}>
              <span>{label(cursor)} · {selected ? `${label(Date.parse(selected.item.start))} – ${label(Date.parse(selected.item.end))}` : "No matching interval"}</span>
              <button className={shared.toolButton} type="button" onClick={() => position(null)}>Clear</button>
            </div>
            {selected && <Selection item={selected.item} source={source} close={close} />}
          </>
        )}
      </div>
      <div className={styles.scales}>
        <strong>{view.rows.length ? `${offset + 1}–${Math.min(offset + pageSize, view.rows.length)} of ${view.rows.length}` : "No matching intervals"}</strong>
        {view.rows.length > pageSize && <div className={styles.pager}>
          {[-1, 1].map((direction) => <button key={direction} type="button" className={shared.toolButton}
            disabled={direction < 0 ? offset === 0 : offset + pageSize >= view.rows.length}
            onClick={() => { setCursor(null); setPage(offset / pageSize + direction); }}>
            {direction < 0 ? "Previous" : "Next"}
          </button>)}
        </div>}
      </div>
      <ol className={styles.rows} aria-label="Activity agenda">
        {view.rows.slice(offset, offset + pageSize).map(({ item, from, durationMs }) => (
          <li key={item.key}>
            <button type="button" aria-pressed={selected?.item === item} onClick={() => position(from)}>
              <span>{label(from)}</span>
              <strong style={{ borderInlineStartColor: tone(item) }}>
                {item.kind === "active" ? (
                  <ToolIcon label={item.label} kind={item.site ? "site" : "app"} size="compact" />
                ) : (
                  <DayReviewIcon
                    name={
                      item.kind === "manual-entry"
                        ? "manual"
                        : item.kind === "idle"
                          ? "idle"
                          : item.kind === "hidden"
                            ? "hidden"
                            : "unknown"
                    }
                  />
                )}
                <span>{item.label}</span>
              </strong>
              <span>{duration(durationMs)}</span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

function InspectorPanel({ source, close }: Pick<AgendaProps, "source" | "close">) {
  const days = useMemo(() => buildAgenda(source), [source]);
  const peak = Math.max(1, ...days.map((entry) => entry.activeMs));
  const [date, setDate] = useState("timeline" in source ? source.date : null);
  const [mode, setMode] = useState<"agenda" | "queue" | "watchers">("agenda");
  const queue = mode === "queue";
  const day = days.find(({ range }) => range.localDate === date) ?? days[0];
  const catalog = "report" in source ? source.report : source.timeline;
  const basis = "report" in source ? source.report.basis : source.basis;
  const filtered = hasActiveOrganizationFilter("report" in source ? source.report.filter : source.filter);
  const title = "timeline" in source && source.week ? "Week agenda" : "Find time";
  const week = "timeline" in source && source.week?.week;
  const dateLabel = queue && week
    ? formatLocalWeekRangeLabel(week.weekStartDate, week.weekEndDate, catalog.reportingTimeZone)
    : day && formatShortLocalDateLabel(day.range.localDate, catalog.reportingTimeZone);
  return (
    <WorkspaceDialog label={title} onDismiss={close} sheet>
      <div className={styles.panel}>
        <header className={styles.scales}>
          <div><h2>{title}</h2>{dateLabel && `${dateLabel} · `}
            {basis === "edited" ? "Edited" : "Observed"} · {catalog.reportingTimeZone}{filtered && " · Filtered"}</div>
          <button type="button" className={shared.toolButton} onClick={close}>Close</button>
        </header>
        <div className={segments.control} role="group" aria-label="Inspection mode">
          <button type="button" aria-pressed={mode === "agenda"} onClick={() => setMode("agenda")}>Agenda</button>
          {"timeline" in source && <button type="button" aria-pressed={queue} onClick={() => setMode("queue")}>Review queue</button>}
          <button type="button" aria-pressed={mode === "watchers"} onClick={() => setMode("watchers")}>Watchers</button>
        </div>
        {catalog.truncated && <div role="status">Partial coverage. Some activity may be missing.</div>}
        {"report" in source && source.report.totals.hiddenMs > 0 && !source.report.hiddenCoverage && (
          <div role="status">This report includes hidden time but has no hidden interval details.</div>
        )}
        {queue && "timeline" in source && <ReviewQueue days={days} source={source} close={close} />}
        <div className={styles.agenda} hidden={queue}>
          {days.length > 1 && <div className={styles.dates} role="group" aria-label="Agenda dates">
            {days.map(({ range, activeMs }) => {
              const name = formatShortLocalDateLabel(range.localDate, range.reportingTimeZone);
              const detail = `${name}, ${duration(activeMs)} active`;
              return <button key={range.localDate} type="button" aria-label={detail} title={detail}
                aria-pressed={day?.range.localDate === range.localDate} onClick={() => setDate(range.localDate)}>
                {name.slice(0, 3)}<strong>{Number(range.localDate.slice(-2))}</strong>
                <span><i style={{ width: `${100 * activeMs / peak}%` }} /></span>
              </button>;
            })}
          </div>}
          {day && mode === "watchers" && <WatcherReport key={day.range.localDate} source={source} day={day} close={close} />}
          {day && mode !== "watchers" && <Agenda key={day.range.localDate} source={source} day={day} close={close} />}
          {!day && <p>No matching dates</p>}
        </div>
      </div>
    </WorkspaceDialog>
  );
}

export function TimeInspector(source: AgendaSource) {
  const [open, setOpen] = useState(false);
  const name = "timeline" in source && source.week ? "Week agenda" : "Find time";
  return <>
    <button type="button" ref={"timeline" in source ? source.triggerRef : undefined}
      aria-label={name} title={name} aria-haspopup="dialog" className={styles.trigger} data-week={name === "Week agenda"}
      onClick={() => setOpen(true)}><DayReviewIcon name="clock" />{name === "Week agenda" ? "Agenda" : <span>{name}</span>}</button>
    {open && <InspectorPanel source={source} close={() => setOpen(false)} />}
  </>;
}
