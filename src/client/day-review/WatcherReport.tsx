import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { WatcherBucketV1, WatcherEvidenceV1 } from "../../contracts/watcherEvidence.ts";
import { formatExactDurationMs, formatLocalDateTimePreview, planRangeSelection } from "../../domain/index.ts";
import { compareLexicographically } from "../../domain/isoInstant.ts";
import { watcherSamples } from "../../domain/watcherFields.ts";
import { watcherReport, type WatcherCondition } from "../../domain/watcherReport.ts";
import { BatchAssignControls } from "./BatchAssignControls.tsx";
import { EvidencePager, useEvidencePage } from "./EvidencePager.tsx";
import { WatcherAccess } from "./WatcherDetails.tsx";
import type { AgendaDay, AgendaSource } from "./timeAgenda.ts";
import shared from "./DayReview.module.css";
import css from "./WatcherReport.module.css";

interface Props { day: AgendaDay; source: AgendaSource; close: () => void }
const emptyEntries = new Set<string>();
const operations = { contains: "Contains", equals: "Equals", "starts-with": "Starts with", "ends-with": "Ends with" };

function Matches({ source, day, close, bucket, fields, incomplete }: Props & {
  bucket: WatcherBucketV1; fields: string[]; incomplete: boolean;
}) {
  const [selected, setField] = useState("");
  const [revealed, revealValues] = useState(false);
  const sensitive = /title|url|uri|href|canonical|note|summary|content|description/i.test(selected);
  const field = !sensitive || revealed ? selected : "";
  const [operation, setOperation] = useState<WatcherCondition["operation"]>("contains");
  const [text, setText] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const { localDate, reportingTimeZone } = day.range;
  const captures = useMemo(() => day.items.filter((item) => item.kind === "active").map((item) => ({
    startMs: Date.parse(item.start), endMs: Date.parse(item.end),
  })), [day]);
  const result = useMemo(() => watcherReport(bucket, { field, operation, text }, captures), [bucket, field, operation, text, captures]);
  const groups = useEvidencePage(result.groups.length, 8);
  const times = useEvidencePage(result.ranges.length, 8);
  const editable = "timeline" in source && source.basis === "edited" && !incomplete && !source.timeline.truncated &&
    !source.timeline.incompleteRanges.length && !source.timeline.webIncompleteRanges?.length && source.onAssign;
  const timeline = "timeline" in source ? source.timeline : null;
  const plan = useMemo(() => preview && timeline ? planRangeSelection({
    spans: timeline.edited.spans.filter((span) => span.kind === "active"),
    contextSpans: timeline.edited.spans, clipRanges: result.ranges, includedEntryIds: emptyEntries,
  }) : null, [preview, timeline, result]);
  const time = (ms: number) => formatLocalDateTimePreview(new Date(ms).toISOString(), reportingTimeZone, localDate, { milliseconds: ms % 1000 !== 0,
    isRangeEnd: ms === day.range.endMs, rangeEndIso: day.range.end });
  function reset() { setSaveFailed(false); setPreview(false); groups.go(1); times.go(1); }
  function captureAt(at: number) {
    return day.items.find((i) => i.kind === "active" && Date.parse(i.start) <= at && at < Date.parse(i.end));
  }
  function reveal(at: number) {
    const item = captureAt(at);
    if (!item) return;
    close();
    if ("report" in source && item.reportInterval) source.onOpenDay(item.reportInterval);
    if ("timeline" in source && item.selection) source.onReveal(item.selection);
  }
  if (!fields.length) return <p>No searchable fields for this watcher on this day.</p>;
  return <>
    <div className={css.filters}>
      <label>Watcher field<select value={selected} onChange={(e) => { reset(); setText(""); revealValues(false); setField(e.currentTarget.value); }}>
        <option value="">Choose a field to show values</option>
        {fields.map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <label>Match<select disabled={!field} value={operation} onChange={(e) => { reset(); setOperation(e.currentTarget.value as WatcherCondition["operation"]); }}>
        {Object.entries(operations).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    {sensitive && <button type="button" className={shared.toolButton} aria-expanded={revealed}
      onClick={() => { reset(); setText(""); revealValues(!revealed); }}>{revealed ? "Hide values" : "Reveal values"}</button>}
    {field && <label>Search values<input type="search" value={text} placeholder="All values" maxLength={512}
      onChange={(e) => { reset(); setText(e.currentTarget.value); }} /></label>}
    {field && <div role="status"><strong>{formatExactDurationMs(result.durationMs)} active</strong> · {result.count} matching {result.count === 1 ? "event" : "events"}</div>}
    {result.count > 0 && <>
      <p>Groups can overlap. The active total counts each moment once. Instant events add no time.</p>
      <EvidencePager label="Value" state={groups} />
      <table><caption>Active time by {field}</caption>
        <thead><tr><th>Value</th><th>Events</th><th>Active</th></tr></thead>
        <tbody>{result.groups.slice(groups.first, groups.end).map((group) => <tr key={group.value}>
          <td><button type="button" className={css.value} disabled={group.value.length > 512}
            onClick={() => { reset(); setOperation("equals"); setText(group.value); }}><bdi>{group.value}</bdi></button></td>
          <td>{group.count}</td><td>{formatExactDurationMs(group.durationMs)}</td>
        </tr>)}</tbody>
      </table>
      {result.instants.length > 0 && <details><summary>Instant events ({result.instants.length})</summary>
        {Array.from(new Set(result.instants), (at) => captureAt(at)
          ? <button type="button" key={at} className={shared.cardActionButton} onClick={() => reveal(at)}>{time(at)} · Show capture</button>
          : <p key={at}>{time(at)} · No matching capture</p>)}
      </details>}
      {result.ranges.length > 0 && <>
        {editable && !preview && <button type="button" className={shared.primaryButton} onClick={() => setPreview(true)}>Preview assignment</button>}
        {!editable && <p>Assign matches from a complete Edited day or week.</p>}
        {plan && timeline && editable && <BatchAssignControls heading="Assign matching time" scopeLabel="watcher matches" variant="inline"
          plan={plan} contextSpans={timeline.edited.spans} projects={timeline.projects ?? []} categories={timeline.categories ?? []}
          includedEntryIds={emptyEntries} isMutating={"timeline" in source && source.busy} localDate={localDate}
          reportingTimeZone={reportingTimeZone} extraNote="Only these ranges will change. This condition does not run on future activity."
          onApply={(submission) => {
            setSaveFailed(false);
            void editable(submission).then((ok) => {
              if (ok) close();
              else setSaveFailed(true);
            }, () => setSaveFailed(true));
          }} />}
        {saveFailed && <p role="alert">Could not save the assignment. Check the selection and try Apply again.</p>}
        <h3>Matching active time</h3>
        <EvidencePager label="Interval" state={times} />
        {result.ranges.slice(times.first, times.end).map((r) => <button type="button" className={shared.cardActionButton}
          key={r.startMs} onClick={() => reveal(r.startMs)}>{time(r.startMs)} to {time(r.endMs)} · Show capture</button>)}
      </>}
    </>}
  </>;
}

function Loaded({ data, ...props }: Props & { data: WatcherEvidenceV1 }) {
  const [choice, choose] = useState("");
  const bucket = data.buckets.find((b) => b.bucketId === choice) ?? data.buckets.find((b) => b.events.length > 0) ?? data.buckets[0];
  const fields = useMemo(() => [...new Set(bucket?.events.flatMap((event) => watcherSamples(event.data).map((item) => item.path)))].sort(compareLexicographically), [bucket]);
  if (!bucket) return <p>{data.incomplete ? "Watcher data is incomplete." : "No watcher data for this day."}</p>;
  return <>
    {data.incomplete && <p role="status">Partial watcher results. Assignments are unavailable.</p>}
    <label>Watcher<select value={bucket.bucketId} onChange={(e) => choose(e.currentTarget.value)}>
      {data.buckets.map((item) => <option key={item.bucketId} value={item.bucketId}>{item.client} · {item.type} · {item.bucketId}</option>)}
    </select></label>
    {bucket.withheld && <p>Private activity withheld.</p>}
    {bucket.status === "unavailable" ? <p>Watcher unavailable.</p> : <Matches {...props} key={bucket.bucketId} bucket={bucket} fields={fields} incomplete={data.incomplete} />}
  </>;
}

function WatcherRead({ access, ...props }: Props & { access: NonNullable<React.ContextType<typeof WatcherAccess>> }) {
  const panel = useRef<HTMLElement>(null);
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<WatcherEvidenceV1 | null>();
  const { startMs, endMs } = props.day.range;
  useEffect(() => {
    if (!access?.deviceId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void access.load({ deviceId: access.deviceId, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }, signal)
      .then((result) => { if (!signal.aborted) setData(result); }, () => { if (!signal.aborted) setData(null); });
    return () => controller.abort();
  }, [access, attempt, startMs, endMs]);
  return <section ref={panel} tabIndex={-1} className={css.report} aria-label="Watcher report">
    {data === undefined && <p role="status">Reading local watchers…</p>}
    {data && <Loaded {...props} data={data} />}
    {data === null && <p role="alert">Could not load watcher data.</p>}
    {(data === null || data?.incomplete) && <button type="button" className={shared.toolButton}
      onClick={() => { panel.current?.focus(); setData(undefined); retry((n) => n + 1); }}>Retry</button>}
  </section>;
}

export function WatcherReport(props: Props) {
  const access = useContext(WatcherAccess);
  if (!access?.deviceId) return <p>Choose a device to inspect watchers.</p>;
  return <WatcherRead key={JSON.stringify([access.deviceId, access.mode, props.day.range.localDate])} access={access} {...props} />;
}
