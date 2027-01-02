import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { addCalendarDays, hasActiveOrganizationFilter, type TimelineOrganizationFilter } from "../../domain/index.ts";
import { starterWeek } from "../../domain/starter.ts";
import { automaticViews, dismissView, keepView, recurringViews, viewDescription, viewKey,
  type SavedView, type ViewPreferences } from "../../domain/savedViews.ts";
import type { DayReviewController } from "./useDayReview.ts";
import { DayReviewIcon } from "./Icons.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import { DiscardDialog } from "./useToolDismiss.tsx";
import styles from "./DayReview.module.css";
import css from "./SavedViews.module.css";

const reference = z.string().regex(/^[\w-]{1,128}$/).nullable();
const settings = z.strictObject({ automatic: z.boolean(), dismissed: z.array(z.string().max(270)).max(1000),
  saved: z.array(z.strictObject({ name: z.string().trim().min(1).max(120), pinned: z.boolean(), projectId: reference, categoryId: reference })
    .refine(hasActiveOrganizationFilter)).max(100) });
const empty: ViewPreferences = { automatic: false, saved: [], dismissed: [] };
const changed = "daysplice-views";
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(changed, callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener(changed, callback); };
}
function read(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function parse(raw: string | null) {
  try { return raw ? settings.parse(JSON.parse(raw)) : empty; } catch { return empty; }
}

interface Props { review: DayReviewController; zone: string; deviceId: string; apply: (filter: TimelineOrganizationFilter) => void }
export function SavedViews(props: Props) {
  const { review, deviceId } = props;
  const key = `daysplice.views.v1:${review.mode}:${deviceId}`;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const prefs = useMemo(() => parse(raw), [raw]);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!open && review.rangeView !== "organize" && !prefs.automatic && !prefs.saved.length && !hasActiveOrganizationFilter(review.organizationFilter)) return null;
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  return <>
    <button type="button" className={review.rangeView === "organize" ? styles.toolButton : styles.secondaryButton}
      ref={trigger} onClick={() => setOpen(true)} aria-haspopup="dialog">
      {review.rangeView === "organize" && <DayReviewIcon name="layers" />}<span>Saved views</span>
    </button>
    {open && <ViewDialog {...props} key={key} storageKey={key} prefs={prefs} raw={raw} close={close} />}
  </>;
}

function ViewDialog({ review, zone, deviceId, apply, prefs, raw, storageKey, close }: Props & {
  prefs: ViewPreferences; raw: string | null; storageKey: string; close: () => void;
}) {
  const { loadEditorDay, todayDate, mode, rulesRefreshVersion, organizationFilter } = review;
  const [draft, setDraft] = useState<SavedView>();
  const draftVersion = useRef(raw);
  function edit(view: SavedView) {
    draftVersion.current = raw;
    setDraft(view);
  }
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ before: ViewPreferences; after: string }>();
  const [retry, setRetry] = useState(0);
  const [pairs, setPairs] = useState<TimelineOrganizationFilter[]>();
  const [failed, setFailed] = useState(false);
  const catalog = { projects: review.catalogProjects, categories: review.catalogCategories };
  const current = viewDescription(organizationFilter, catalog);
  const saved = [...prefs.saved].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  const suggestions = automaticViews(prefs, pairs ?? [], catalog);
  const latest = review.aiData.autoStatus?.runs[0];
  useEffect(() => {
    if (!prefs.automatic || !todayDate) return;
    const controller = new AbortController();
    const end = mode === "demo" ? addCalendarDays(todayDate, 7) : todayDate;
    const bounds = starterWeek(end, zone);
    void loadEditorDay({ kind: "half-open-range", deviceId, ...bounds }, controller.signal).then((timeline) => {
      if (controller.signal.aborted) return;
      setFailed(timeline.truncated);
      setPairs(timeline.truncated ? [] : recurringViews(timeline.edited.spans, zone));
    }, () => { if (!controller.signal.aborted) { setFailed(true); setPairs([]); } });
    return () => controller.abort();
  }, [deviceId, zone, mode, loadEditorDay, prefs.automatic, todayDate, rulesRefreshVersion, retry, latest?.revision, latest?.rollbackRevision]);

  function save(next: ViewPreferences, undo = false) {
    setError("");
    if (read(storageKey) !== (draft ? draftVersion.current : raw)) {
      setError("Saved views changed in another tab. Reopen the list.");
      return false;
    }
    try {
      const after = JSON.stringify(settings.parse(next));
      window.localStorage.setItem(storageKey, after);
      setLast(undo ? undefined : { before: prefs, after });
      setDraft(undefined);
      window.dispatchEvent(new Event(changed));
      return true;
    } catch { setError("Could not save this view. Check browser storage and the name, then retry."); return false; }
  }
  const dismiss = () => draft ? setDiscard(true) : close();
  function row(view: SavedView, automatic: boolean) {
    const details = viewDescription(view, catalog);
    return <li key={viewKey(view)} className={css.row}>
      <div><strong>{view.name}</strong>
        {!automatic && <p>{details?.label ?? "Item removed"}{details?.archived && " · Archived"}</p>}
        {automatic && <p>Repeated on multiple days · Automatic</p>}
      </div>
      <div className={css.actions}>
        <button className={css.button} type="button" disabled={!details} aria-label={`Open ${view.name}`} onClick={() => { close(); apply(view); }}>Open</button>
        <button className={css.button} type="button" aria-label={`${view.pinned ? "Unpin" : "Pin"} ${view.name}`} onClick={() => save(keepView(prefs, { ...view, pinned: !view.pinned }))}>{view.pinned ? "Unpin" : "Pin"}</button>
        <button className={css.button} type="button" aria-label={`Rename ${view.name}`} onClick={() => edit(view)}>Rename</button>
        <button className={css.button} type="button" aria-label={`Dismiss ${view.name}`} onClick={() => save(dismissView(prefs, view))}>Dismiss</button>
      </div>
    </li>;
  }
  return <WorkspaceDialog label="Saved views" onDismiss={dismiss}>
    <div className={css.panel}>
      <div className={css.actions}><h2>Saved views</h2><button className={css.button} type="button" onClick={dismiss}>Close</button></div>
      {draft ? <form className={css.panel} onSubmit={(event) => { event.preventDefault(); save(keepView(prefs, draft)); }}>
        <label>View name<input className={css.input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={120} /></label>
        <div className={css.actions}><button className={css.button} type="submit" disabled={!draft.name.trim()}>Save view</button>
          <button className={css.button} type="button" onClick={() => setDraft(undefined)}>Cancel</button></div>
      </form> : <>
        <p>Open a view to change only the project and category. Names and choices stay in this browser for the selected device.</p>
        {current?.label && !saved.some((v) => viewKey(v) === viewKey(organizationFilter)) &&
          <button className={css.button} type="button" onClick={() => edit({ ...organizationFilter, name: current.label.slice(0, 120), pinned: false })}>Save current filters</button>}
        <label><input type="checkbox" checked={prefs.automatic} onChange={(e) => {
          if (save({ ...prefs, automatic: e.target.checked })) { setPairs(undefined); setFailed(false); }
        }} /> Create up to three automatic views</label>
        <p>When you open this list, Daysplice checks the last seven completed days of Edited time for repeated combinations. No AI request is needed.</p>
        {prefs.automatic && !pairs && <p role="status">Checking recent combinations…</p>}
        {prefs.automatic && failed && <div role="alert">Could not read a complete week. <button className={css.button} type="button" onClick={() => { setFailed(false); setPairs(undefined); setRetry(retry + 1); }}>Retry</button></div>}
        <ul className={css.panel}>{saved.map((v) => row(v, false))}{suggestions.map((v) => row(v, true))}</ul>
        {!saved.length && !suggestions.length && <p>No saved views yet. Choose a project or category to save its filter.</p>}
        {last && last.after === raw && <button className={css.button} type="button" onClick={() => save(last.before, true)}>Undo view change</button>}
      </>}
      {error && <p role="alert">{error}</p>}
      {discard && <DiscardDialog message="Discard your view name?" keep={() => setDiscard(false)} discard={close} />}
    </div>
  </WorkspaceDialog>;
}
