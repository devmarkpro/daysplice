import { useEffect, useMemo, useRef, useState } from "react";
import type { TitleReview, TitleResults, TitleSuggestion } from "../../contracts/aiTitles.ts";
import type { AiPacketPreviewResponseV1 } from "../../contracts/aiPolicy.ts";
import { formatLocalTimeInTimeZone } from "../../domain/index.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector } from "./PayloadInspector.tsx";
import buttons from "../settings/SettingsView.module.css";
import rail from "../day-review/AgentApprovalsPanel.module.css";
import form from "./AiData.module.css";
import css from "./BriefPanel.module.css";

export function useTitleReview(api: AiDataApi, deviceId: string | undefined, date: string | null,
  revision: number | undefined, active: boolean, busy: boolean) {
  const scope = useMemo(() => deviceId && date ? { deviceId, date } : null, [deviceId, date]);
  const [loaded, setLoaded] = useState<{ scope: typeof scope; data: TitleResults }>();
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1>();
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [refresh, setRefresh] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const result = active && loaded?.scope === scope ? loaded?.data : undefined;
  const readKey = useMemo(() => ({ active, scope, revision, refresh }), [active, scope, revision, refresh]);
  const [checked, setChecked] = useState<typeof readKey>();
  const reading = !!scope && active && readKey !== checked;
  const [previousScope, setPreviousScope] = useState(scope);
  if (scope !== previousScope) {
    setPreviousScope(scope);
    setPreview(undefined);
    setError("");
    setStatus("");
    setPending("");
    setSelected({});
    setEdits({});
  }
  useEffect(() => {
    if (!scope || !active) return;
    const request = new AbortController();
    void api.readTitles(scope, request.signal).then((data) => {
      if (request.signal.aborted) return;
      setLoaded({ scope, data });
      setError("");
    }).catch(() => { if (!request.signal.aborted) setError("Could not load suggestions. Try again."); })
      .finally(() => {
        if (request.signal.aborted) return;
        setPreview(undefined);
        setPending("");
        setChecked(readKey);
      });
    return () => { request.abort(); controller.current?.abort(); };
  }, [api, scope, active, readKey]);

  async function act(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (reading || pending) return;
    const request = new AbortController();
    controller.current = request;
    setPending(label);
    setStatus("");
    setError("");
    try { await task(request.signal); }
    catch (e) { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Could not update suggestions."); }
    finally { if (!request.signal.aborted) setPending(""); }
  }
  function generate() {
    if (!scope) return;
    void act(preview ? "Writing titles…" : "Preparing preview…", async (signal) => {
      if (!preview) {
        const { policy } = await api.load(signal);
        const packet = await api.preview({ feature: "session-titles", basis: "edited", date: scope.date, expectedRevision: policy.policyRevision });
        if (!signal.aborted) setPreview(packet);
        return;
      }
      const { previewId, packetHash, rememberedApprovalActive: remember } = preview;
      setPreview(undefined);
      const data = await api.generateTitles({ ...scope, approval: { previewId, packetHash, remember } }, signal);
      if (signal.aborted) return;
      setLoaded({ scope, data });
      if (data.error) setError(data.error.message);
      else setStatus("Review the proposed titles below or beside each session.");
    });
  }
  function decide(action: TitleReview["action"], rows: TitleSuggestion[]) {
    if (!scope || !rows.length) return;
    setPreview(undefined);
    void act("Saving your choices…", async (signal) => {
      const data = await api.reviewTitles({ ...scope, action, selected: rows.map(({ id }) => ({ id,
        ...(action === "approve" && edits[id] !== undefined ? { title: edits[id] } : {}) })) });
      if (signal.aborted) return;
      setLoaded({ scope, data });
      setStatus(`${action === "approve" ? "Accepted" : "Dismissed"} ${data.changed} of ${rows.length}.`);
    });
  }
  const valid = (row: TitleSuggestion) => (edits[row.id] ?? row.title).trim().length >= 2;
  const chosen = result?.items.filter((r) => !r.stale && selected[r.id]) ?? [];
  const disabled = reading || !!pending || busy;
  return { result, preview: reading ? undefined : preview, selected, edits, status, error, disabled,
    pending: reading ? "Checking sessions…" : pending, generate, decide, chosen, valid,
    retry: () => { setPending("Checking sessions…"); setError(""); setRefresh((v) => v + 1); },
    cancel: () => { controller.current?.abort(); setPreview(undefined); setPending(""); setStatus("Cancelled."); },
    remember: (checked: boolean) => { if (preview) setPreview({ ...preview, rememberedApprovalActive: checked }); },
    select: (id: string, checked: boolean) => setSelected({ ...selected, [id]: checked }),
    edit: (id: string, title: string) => setEdits({ ...edits, [id]: title }),
  };
}

export type TitleReviewState = ReturnType<typeof useTitleReview>;

export function TitleChoice({ review, item, time, inline }: {
  review: TitleReviewState; item: TitleResults["items"][number]; time: string; inline?: boolean;
}) {
  const { disabled, decide, edits } = review;
  const [editing, setEditing] = useState(edits[item.id] !== undefined);
  return <div className={inline ? css.inlineTitle : form.preview}>
    {!inline && <label className={form.check}><input type="checkbox" checked={!!review.selected[item.id]}
      disabled={disabled || item.stale} onChange={(e) => review.select(item.id, e.currentTarget.checked)} />
      {time} · {item.stale ? "Out of date" : "Select title"}</label>}
    {editing ? <label>Title at {time}<input value={edits[item.id] ?? item.title} minLength={2} maxLength={60}
      disabled={disabled} onChange={(e) => review.edit(item.id, e.currentTarget.value)} /></label>
      : <strong>{edits[item.id] ?? item.title}</strong>}
    {!inline && <p>{item.summary}</p>}
    <div className={buttons.actionGroup}>
      {!item.stale && <>
        <button type="button" className={buttons.secondaryButton} disabled={disabled || !review.valid(item)}
          onClick={() => decide("approve", [item])}>{editing ? "Edit & accept" : "Accept"}</button>
        {!editing && <button type="button" className={buttons.secondaryButton} disabled={disabled} onClick={() => setEditing(true)}>Edit title</button>}
      </>}
      <button type="button" className={buttons.secondaryButton} disabled={disabled} onClick={() => decide("dismiss", [item])}>Dismiss</button>
    </div>
  </div>;
}

export function TitlePanel({ review, zone, close, settings }: { review: TitleReviewState; zone: string; close: () => void; settings: () => void }) {
  const { result, pending, preview, disabled, chosen } = review;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section id="title-review" className={css.panel} aria-label="Session title suggestions" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
    <div className={rail.header}><h2 tabIndex={-1} ref={heading} className={rail.title}>Title my day</h2>
      <button type="button" className={buttons.secondaryButton} onClick={close}>Close</button></div>
    <div className={form.panel}>
      <p>Choose which titles to keep. Accepting a title pins the session without changing its notes or assignments.</p>
      {review.error && <div role="alert" className={buttons.errorBanner}>{review.error}
        <button type="button" className={buttons.secondaryButton} onClick={review.retry}>Refresh suggestions</button></div>}
      {(pending || review.status) && <p role="status">{pending || review.status}</p>}
      {pending === "Writing titles…" && <button type="button" className={buttons.secondaryButton} onClick={review.cancel}>Cancel</button>}
      {result && !result.enabled && <button className={buttons.secondaryButton} onClick={settings} type="button">Set up a provider</button>}
      {preview && <PayloadInspector preview={preview} busy={disabled} onRemember={review.remember} />}
      {result?.enabled && (preview?.packet.sessions.length === 0 ? <p>No more eligible sessions.</p> :
        <button type="button" className={buttons.primaryButton} disabled={disabled} onClick={review.generate}>{preview ? "Suggest titles" : "Preview sessions"}</button>)}
      {!!result?.items.length && <button type="button" className={buttons.primaryButton}
        disabled={disabled || !chosen.length || chosen.length > 40 || !chosen.every(review.valid)} onClick={() => review.decide("approve", chosen)}>
        Accept selected ({chosen.length})</button>}
      {result?.items.map((item) => <TitleChoice key={item.id} item={item} review={review} time={formatLocalTimeInTimeZone(item.start, zone)} />)}
    </div>
  </section>;
}
