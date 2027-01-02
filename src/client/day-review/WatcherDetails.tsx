import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { WatcherBucketV1, WatcherEventV1, WatcherEvidenceV1 } from "../../contracts/index.ts";
import { formatExactDurationMs } from "../../domain/index.ts";
import type { DayspliceClient } from "../api/index.ts";
import { EvidencePager, useEvidencePage } from "./EvidencePager.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import shared from "./DayReview.module.css";
import css from "./WatcherDetails.module.css";

interface Access {
  deviceId: string | null;
  mode: string;
  load: DayspliceClient["getWatcherEvidence"];
}
interface Interval { start: string; end: string; zone: string; label?: string }
export const WatcherAccess = createContext<Access | null>(null);

const roles = { contributing: "Contributing", overlapping: "Overlapping", unverified: "Unverified" };

function eventRange(event: Interval | WatcherEventV1, clock: Intl.DateTimeFormat) {
  const start = Date.parse(event.start);
  const end = Date.parse(event.end);
  if (end === start) return `${clock.format(start)} · Instant`;
  return `${clock.format(start)} – ${clock.format(end)} · ${formatExactDurationMs(end - start)}`;
}

function FieldList({ event, clock }: { event: WatcherEventV1; clock: Intl.DateTimeFormat }) {
  const timestamp = new Intl.DateTimeFormat("en-GB", {
    timeZone: clock.resolvedOptions().timeZone, year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, timeZoneName: "shortOffset",
  });
  return <dl className={css.fields}>
    <div><dt>Event ID</dt><dd>{event.id ?? "Not supplied"}</dd></div>
    <div><dt>Start</dt><dd><time dateTime={event.start}>{timestamp.format(Date.parse(event.start))}</time></dd></div>
    <div><dt>End</dt><dd><time dateTime={event.end}>{timestamp.format(Date.parse(event.end))}</time></dd></div>
    {Object.entries(event.data).map(([key, value]) => (
      <div key={key}>
        <dt><bdi>{key}</bdi></dt>
        <dd dir="auto">{typeof value === "string" ? value || '""' : JSON.stringify(value, null, 2)}</dd>
      </div>
    ))}
  </dl>;
}

function EventDetails({ event, clock }: { event: WatcherEventV1; clock: Intl.DateTimeFormat }) {
  const [expanded, setExpanded] = useState(false);
  return <details className={css.event} onToggle={(e) => setExpanded(e.currentTarget.open)}>
    <summary>
      <span data-role={event.role}>{roles[event.role]}</span>
      <span>{eventRange(event, clock)}</span>
    </summary>
    {expanded && <FieldList event={event} clock={clock} />}
  </details>;
}

function WatcherGroup({ bucket, clock }: { bucket: WatcherBucketV1; clock: Intl.DateTimeFormat }) {
  const { events } = bucket;
  const page = useEvidencePage(events.length, 8);
  return <section className={css.group} aria-label={bucket.bucketId}>
    <header><h3>{bucket.client}</h3><span>{events.length} {events.length === 1 ? "event" : "events"}</span></header>
    <p>{bucket.type} · {bucket.bucketId}</p>
    {bucket.status === "unavailable" && <p>Watcher unavailable.</p>}
    {bucket.status === "partial" && <p>Some details are missing or shortened.</p>}
    {bucket.withheld && <p>Private activity withheld.</p>}
    <EvidencePager label="Event" state={page} />
    {events.slice(page.first, page.end).map((event, i) => (
      <EventDetails key={`${event.id}:${event.start}:${page.first + i}`} event={event} clock={clock} />
    ))}
  </section>;
}

function Results({ response, clock }: { response: WatcherEvidenceV1; clock: Intl.DateTimeFormat }) {
  const visible = response.buckets.filter((b) => b.events.length > 0 || b.status !== "ok" || b.withheld);
  const empty = response.buckets.filter((b) => !visible.includes(b));
  return <>
    {visible.some((b) => b.events.some((e) => e.role === "unverified")) && (
      <p>Unverified events could not be matched to the timeline.</p>
    )}
    {response.incomplete && <p role="status">Some evidence is unavailable or limited. Try a shorter interval.</p>}
    {visible.length === 0 && <p>No watcher events to show for this interval.</p>}
    {visible.map((bucket) => <WatcherGroup key={bucket.bucketId} bucket={bucket} clock={clock} />)}
    {empty.length > 0 && <details className={css.empty}>
      <summary>Watchers with no events ({empty.length})</summary>
      {empty.map((b) => <p key={b.bucketId}>{b.bucketId} · {b.type}</p>)}
    </details>}
  </>;
}

type ReadState = { status: "loading" | "failed" } | { status: "loaded"; response: WatcherEvidenceV1 };

function WatcherDialog({ interval, deviceId, load, close }: {
  interval: Interval; deviceId: string; load: Access["load"]; close: () => void;
}) {
  const [state, setState] = useState<ReadState>({ status: "loading" });
  const closeButton = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const { start, end, zone } = interval;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void load({ deviceId, start, end }, signal).then((response) => {
      if (!signal.aborted) setState({ status: "loaded", response });
    }, () => {
      if (!signal.aborted) setState({ status: "failed" });
    });
    return () => controller.abort();
  }, [load, start, end, deviceId, attempt]);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return <WorkspaceDialog label="Watcher details" onDismiss={close} sheet>
    <div className={css.panel}>
      <header className={css.heading}>
        <h2>Watcher details</h2>
        <button ref={closeButton} type="button" className={shared.toolButton} onClick={close}>Close</button>
      </header>
      <div className={css.body}>
        <div><strong>{eventRange(interval, clock)}</strong> · {zone}</div>
        <p>Contributing events explain Observed time. Overlapping events add context, not time.</p>
        {state.status === "loading" && <p role="status">Reading local watchers…</p>}
        {state.status === "loaded" && <Results response={state.response} clock={clock} />}
        {state.status === "failed" && <p role="alert">Could not load watcher details.</p>}
        {(state.status === "failed" || (state.status === "loaded" && state.response.incomplete)) && (
          <button type="button" className={shared.toolButton} onClick={() => {
            closeButton.current?.focus();
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}>Retry</button>
        )}
      </div>
    </div>
  </WorkspaceDialog>;
}

function Trigger({ interval, deviceId, load }: { interval: Interval; deviceId: string; load: Access["load"] }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={`${shared.cardActionButton} ${css.trigger}`} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>{interval.label ?? "Watcher details"}</button>
    {open && <WatcherDialog interval={interval} deviceId={deviceId} load={load} close={() => setOpen(false)} />}
  </>;
}

export function WatcherDetails(interval: Interval) {
  const access = useContext(WatcherAccess);
  if (!access?.deviceId) return null;
  return <Trigger key={JSON.stringify([access.mode, access.deviceId, interval.start, interval.end])}
    deviceId={access.deviceId} load={access.load} interval={interval} />;
}
