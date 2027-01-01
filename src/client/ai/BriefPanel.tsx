import { useEffect, useRef, useState } from "react";
import { aiBriefStyleV1Schema, type AiBriefStyleV1, type BriefArtifactV1, type BriefResponseV1 } from "../../contracts/aiBrief.ts";
import type { AiPacketPreviewResponseV1 } from "../../contracts/aiPolicy.ts";
import type { EditedTimelineResponseV1 } from "../../contracts/index.ts";
import { renderAiFact, renderAiText, standupText } from "../../domain/aiGrounding.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector } from "./PayloadInspector.tsx";
import buttons from "../settings/SettingsView.module.css";
import rail from "../day-review/AgentApprovalsPanel.module.css";
import form from "./AiData.module.css";
import css from "./BriefPanel.module.css";

type Citation = (start: string) => void;
const styleKey = "daysplice.daily-brief.style.v1";
function readStyle(): AiBriefStyleV1 {
  try { return aiBriefStyleV1Schema.parse(JSON.parse(localStorage.getItem(styleKey) ?? "null")); }
  catch { return { language: "English", length: "standard", instructions: "" }; }
}

function BriefResult({ artifact, stale, onCitation }: { artifact: BriefArtifactV1; stale: boolean; onCitation: Citation }) {
  const { brief, citations, facts } = artifact;
  const bullets = (items: typeof brief.highlights) => <ul>{items.map((bullet, i) => <li key={i}>
    {renderAiText(bullet.text, facts)}
    {bullet.citations.map((id) => {
      const anchor = citations.find((c) => c.handle === id);
      return anchor && <button key={id} type="button" disabled={stale} aria-label={`Go to session ${id}`}
        onClick={() => onCitation(anchor.start)}>{id}</button>;
    })}
  </li>)}</ul>;
  const lines = (items: typeof brief.highlights) => items.map((b) => `- ${renderAiText(b.text, facts)}`).join("\n");
  const [draft, setDraft] = useState({ Yesterday: lines(brief.highlights), "Today's focus": lines(brief.nextFocus),
    Blockers: artifact.blockers.join("\n") });
  const [notice, setNotice] = useState("");
  async function copy(markdown: boolean) {
    const text = standupText(draft, markdown);
    try {
      await navigator.clipboard.writeText(text);
      setNotice(markdown ? "Copied Markdown." : "Copied plain text.");
    } catch { setNotice("Could not copy. Select the draft text to copy it manually."); }
  }
  return <>
    <h3>Highlights</h3>{bullets(brief.highlights)}
    {brief.distractions.length > 0 && <><h3>Focus & distractions</h3>{bullets(brief.distractions)}</>}
    {brief.nextFocus.length > 0 && <><h3>Suggested focus</h3>{bullets(brief.nextFocus)}</>}
    <h3>Where time went</h3>
    <dl>{facts.filter((fact) => ["Total active time", "Idle", "Unknown", "Hidden"].includes(fact.label)).map((fact) =>
      <div className={form.line} key={fact.id}><dt>{fact.label}</dt><dd>{renderAiFact(fact)}</dd></div>)}</dl>
    <h3>Standup draft</h3>
    {Object.entries(draft).map(([label, value]) => <label key={label}>{label}
      <textarea rows={label === "Yesterday" ? 5 : 3} value={value}
        onChange={(e) => { setNotice(""); setDraft({ ...draft, [label]: e.currentTarget.value }); }} />
    </label>)}
    <p>Edits stay here until you leave or regenerate.</p>
    <div className={buttons.actionGroup}>
      <button className={buttons.secondaryButton} type="button" onClick={() => void copy(false)}>Copy plain text</button>
      <button className={buttons.secondaryButton} type="button" onClick={() => void copy(true)}>Copy Markdown</button>
    </div>
    {notice && <p role="status">{notice}</p>}
  </>;
}

export function BriefPanel({ api, timeline, date, deviceId, demo, onClose, onSettings, onCitation }: {
  timeline: EditedTimelineResponseV1;
  api: AiDataApi; date: string; deviceId: string; demo: boolean; onClose: () => void; onSettings: () => void; onCitation: Citation;
}) {
  const [result, setResult] = useState<BriefResponseV1>();
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1>();
  const [style, setStyle] = useState<AiBriefStyleV1>(() => demo ? { language: "English", length: "standard", instructions: "" } : readStyle());
  const [activity, setPending] = useState("Loading brief…");
  const [checkedTimeline, setCheckedTimeline] = useState(timeline);
  const checking = checkedTimeline !== timeline;
  const pending = checking ? "Checking for changes…" : activity;
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const active = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const request = new AbortController();
    active.current = request;
    void api.readBrief({ date, deviceId }, request.signal).then((data) => {
      if (!request.signal.aborted && active.current === request) {
        setPreview(undefined);
        setResult(data);
        setError("");
      }
    }).catch((e: unknown) => {
      if (!request.signal.aborted && active.current === request) {
        setResult((previous) => previous ? { ...previous, stale: true } : previous);
        setError(e instanceof Error ? e.message : "Could not load the brief.");
      }
    }).finally(() => {
      if (!request.signal.aborted && active.current === request) {
        setCheckedTimeline(timeline);
        setPending("");
      }
    });
    return () => active.current?.abort();
  }, [api, date, deviceId, timeline, reload]);

  async function run(send: boolean) {
    if (pending) return;
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    setError("");
    try {
      let packet = preview;
      if (!packet) {
        setPending("Preparing preview…");
        const { policy } = await api.load(signal);
        signal.throwIfAborted();
        const next = await api.preview({ feature: "daily-brief", date, basis: "edited", expectedRevision: policy.policyRevision });
        signal.throwIfAborted();
        if (!send || !next.rememberedApprovalActive || next.providerId !== result?.approvedProviderId || !next.packet.sessions.length) {
          setPreview(next);
          return;
        }
        packet = next;
      }
      if (!send || !packet.packet.sessions.length) return;
      setPreview(undefined);
      setPending(demo ? "Building the example…" : "Writing your daily brief…");
      const { previewId, packetHash, rememberedApprovalActive: remember } = packet;
      if (!demo) {
        try { localStorage.setItem(styleKey, JSON.stringify(style)); } catch { /* Storage is optional. */ }
      }
      const data = await api.generateBrief({ deviceId, date, style, approval: { previewId, packetHash, remember } }, signal);
      signal.throwIfAborted();
      setResult({ ...data, approvedProviderId: remember ? packet.providerId : null });
      if (data.error) setError(`${data.error.message} ${data.error.guidance}`);
      heading.current?.focus();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Could not generate the brief. Try again.");
    } finally {
      if (!signal.aborted) setPending("");
    }
  }
  return <section className={css.panel} aria-label="Assistant" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
    <div className={rail.header}>
      <div className={rail.titleGroup}><h2 className={rail.title} ref={heading} tabIndex={-1}>Daily brief</h2>
        <span className={rail.subtitle}>{date} · Edited{demo && " · Demo"}</span></div>
      <button type="button" className={buttons.secondaryButton} onClick={onClose}>Close</button>
    </div>
    <div className={form.panel}>
      {error && <div role="alert" className={buttons.errorBanner}>{error}</div>}
      {!result && !pending && <button type="button" className={buttons.secondaryButton}
        onClick={() => { setPending("Loading brief…"); setError(""); setReload(reload + 1); }}>Retry</button>}
      {result?.stale && <strong role="status">Out of date</strong>}
      {result && !result.enabled && <><p>Choose and enable a CLI in AI & MCP to write a brief.</p>
        <button type="button" className={buttons.secondaryButton} onClick={onSettings}>Open settings</button></>}
      {result?.enabled && <>
        <p>{demo ? "This example uses invented activity and stays in your browser." : "Your CLI may use a hosted model. The brief covers the full day, regardless of filters."}</p>
        {!demo && <details><summary>Writing preferences</summary><div className={form.panel}>
          <label>Language<input value={style.language} maxLength={50} disabled={!!pending} onChange={(e) => setStyle({ ...style, language: e.currentTarget.value })} /></label>
          <label>Length<select value={style.length} disabled={!!pending} onChange={(e) => setStyle({ ...style, length: e.currentTarget.value as AiBriefStyleV1["length"] })}>
            <option value="short">Short</option><option value="standard">Standard</option><option value="detailed">Detailed</option>
          </select></label>
          <label>Style instructions sent to the CLI<textarea value={style.instructions} maxLength={500} disabled={!!pending}
            onChange={(e) => setStyle({ ...style, instructions: e.currentTarget.value })} /></label>
        </div></details>}
        {!checking && preview && <PayloadInspector preview={preview} busy={!!pending} onRemember={(checked) => setPreview({ ...preview, rememberedApprovalActive: checked })} />}
        {preview?.packet.sessions.length === 0 && <p>No sessions to summarize. Check the day and exclusions.</p>}
        {!pending && !preview && result.approvedProviderId && <button type="button" className={buttons.secondaryButton}
          onClick={() => void run(false)}>Preview data</button>}
        {!pending && (preview?.packet.sessions.length === 0 ? <button type="button" className={buttons.secondaryButton}
          onClick={onSettings}>Open settings</button> : <button type="button" className={buttons.primaryButton} disabled={!style.language.trim()}
          onClick={() => void run(!!preview || !!result.approvedProviderId)}>
          {preview ? "Generate brief" : result.approvedProviderId ? `${result.artifact ? "Regenerate" : "Generate"} with ${result.approvedProviderId}` : result.artifact ? "Regenerate" : "Preview data"}
        </button>)}
      </>}
      {pending && <p role="status" aria-atomic="true">{pending}</p>}
      {pending && !checking && result && <button type="button" className={buttons.secondaryButton}
        onClick={() => { active.current?.abort(); setPreview(undefined); setPending(""); setError("Cancelled."); }}>Cancel</button>}
      {result?.artifact && <BriefResult key={result.artifact.runId} artifact={result.artifact} stale={checking || result.stale} onCitation={onCitation} />}
    </div>
  </section>;
}
