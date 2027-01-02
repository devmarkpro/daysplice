import { runEvents } from "../../domain/notifications.ts";
import { Notifications, focusRun } from "./Notifications.tsx";
import { Corrections, signalLabel, type CorrectionCatalog } from "./Corrections.tsx";
import { StarterPanel, type StarterScope } from "./StarterPanel.tsx";
import { useLayoutEffect, useState } from "react";
import { aiDisplayProviderIdV1Schema } from "../../contracts/ai.ts";
import { autopilotPreferences, type AutoCommand, type AutopilotPreferences, type AutopilotResponse, type AutopilotRun } from "../../contracts/autopilot.ts";
import { standardPreferences } from "../../domain/autopilot.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

const labels = { titles: "Label completed sessions", assignments: "Assign unassigned time", rules: "Add up to two verified rules",
  brief: "Write the Daily Brief", weekly: "Write the Weekly Review" };
const secondary = styles.secondaryButton;
const primary = styles.primaryButton;
const notices = { "unused-rule": "An enabled rule had no wins in the last seven days.", "rule-conflict": "A proposed rule did not pass its checks.",
  "archived-name": "An archived name was skipped.", "high-share": "A new item would take most of the day. Choose Preview again to review it." };
function counts(run: AutopilotRun) {
  const added = run.createdProjects || run.createdCategories ? ` · ${run.createdProjects ?? 0} new projects · ${run.createdCategories ?? 0} new categories` : "";
  return `${run.labels} labels · ${run.assignments} assignments · ${run.rules} rules${added}`;
}

export function AutopilotTab({ api, date, onDirtyChange, starter, catalog, zone, target, onFocused, standalone = false }: { target?: string | null; onFocused?: () => void; zone?: string | null; catalog?: CorrectionCatalog | undefined; starter?: StarterScope | undefined; standalone?: boolean; api: AiDataApi; date: string | null; onDirtyChange: (value: boolean) => void }) {
  const [draft, setDraft] = useState<AutopilotPreferences>();
  const [starterDirty, setStarterDirty] = useState(false);
  useLayoutEffect(() => {
    onDirtyChange(!!draft || starterDirty);
    return () => onDirtyChange(false);
  }, [draft, onDirtyChange, starterDirty]);
  const Heading = standalone ? "h2" : "h3";
  const Subheading = standalone ? "h3" : "h4";
  const [pending, setPending] = useState<{ command: AutoCommand; data: AutopilotResponse }>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(api.demo ? date ?? "2026-03-09" : "");
  const data = api.autoStatus;
  useLayoutEffect(() => {
    if (!target || !data || draft || pending) return;
    focusRun(target);
    onFocused?.();
  }, [target, data, draft, pending, onFocused]);
  async function perform(command: AutoCommand) {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await api.autopilot(command);
      setPending(response.pendingHash ? { command, data: response } : undefined);
      if (!response.pendingHash) { setMessage(response.message); setDraft(undefined); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Refresh Autopilot and try again."); }
    finally { setBusy(false); }
  }
  if (!data) return <div className={css.panel}><p role="status">{error || "Checking Autopilot settings…"}</p>
    <button className={secondary} disabled={busy} onClick={() => void perform({ action: "status" })}>Refresh</button></div>;
  const { settings, runs } = data;
  const { state, preferences, revision } = settings;
  const exceptions = runs.filter((run) => runEvents(run).includes("exceptions"));
  async function configure(preset: "current" | "full" | "standard" | "hands-off" | "suggest") {
    setBusy(true); setError(""); setMessage("");
    try {
      const provider = aiDisplayProviderIdV1Schema.safeParse(await api.autoProvider());
      if (!provider.success) throw new Error("Choose and enable a provider in Providers first.");
      const deviceId = await api.autoDevice();
      const next = standardPreferences(deviceId, provider.data, preset === "full");
      if (preset === "current" && preferences) {
        setDraft({ ...preferences, providerId: provider.data, deviceId, learned: preferences.deviceId === deviceId ? preferences.learned : [] });
        return;
      }
      if (preset === "hands-off") {
        next.createProjects = true;
        next.createCategories = true;
        next.onOpen = true;
        next.nightly = true;
        next.actions.brief = true;
        next.actions.weekly = true;
      }
      if (preset === "suggest") next.suggestOnly = true;
      setDraft(next);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load your provider."); }
    finally { setBusy(false); }
  }
  const prefs = draft ?? preferences;
  const suggest = !!preferences?.suggestOnly;
  const runLabel = settings.firstRun ? "Preview first run" : "Run Autopilot";
  const title = settings.firstRun ? "Preview your first run" : "Run on demand";
  const description = settings.firstRun ? "Preview before applying changes." : "Runs apply approved changes automatically.";
  const preview = pending?.data.preview;
  const rollback = pending?.command.action === "rollback";
  function confirm() {
    if (!pending?.data.pendingHash) return;
    const { command, data: { pendingHash: hash } } = pending;
    if (command.action === "settings") void perform({ ...command, input: { ...command.input, consentHash: hash } });
    if (command.action === "run") void perform({ ...command, input: { ...command.input, dryRun: false, confirm: hash } });
    if (command.action === "rollback") void perform({ ...command, input: { ...command.input, confirm: hash } });
  }
  return <div className={css.panel}>
    <Heading>Autopilot · {state}</Heading>
    {runs[0] && <p>Latest activity: {runs[0].date} · {runs[0].status}</p>}
    {exceptions.length > 0 && <details className={css.preview}>
      <summary>Needs you ({exceptions.length})</summary>
      <p>Review the affected runs below. Check provider settings after failures and resume only when ready.</p>
      {exceptions.map((run) => <p key={run.id}>{run.date} · {run.reason ?? "Check rejected changes"}</p>)}
    </details>}
    <p>Organize completed work automatically. Turning it off keeps earlier changes. You can still undo a run.</p>
    {api.demo && <p>Demo uses invented sessions. Scheduled runs require the local service.</p>}
    {standalone && zone && !pending && !draft && <Notifications demo={api.demo} runs={runs} zone={zone} webPush={api.webPush} />}
    {starter && <StarterPanel key={`${starter.deviceId}:${starter.today}:${starter.zone}`} scope={starter} api={api} onDirty={setStarterDirty} />}
    {error && <div className={styles.errorBanner} role="alert">{error}</div>}
    <div role="status">{busy ? "Working…" : message || (data.message.startsWith("Paused.") ? data.message : "")}</div>
    <fieldset className={css.panel} disabled={busy}>
      {!pending && !draft && <>
        <div className={css.line}>
          <button className={state === "off" ? primary : secondary} onClick={() => void configure("current")}>{preferences ? "Change settings" : "Set up Autopilot"}</button>
          <button className={secondary} onClick={() => void configure("suggest")}>Suggest only</button>
          <button className={secondary} onClick={() => void configure("standard")}>Standard</button>
          <button className={secondary} onClick={() => void configure("hands-off")}>Hands-off</button>
          <button className={secondary} onClick={() => void configure("full")}>Full Autopilot preset</button>
          {preferences && <><button className={secondary} onClick={() => void perform({ action: state === "paused" ? "resume" : "pause" })}>{state === "paused" ? "Resume" : "Pause"}</button>
            <button className={secondary} onClick={() => void perform({ action: "settings", input: { expectedRevision: revision, preferences: null } })}>Turn off</button></>}
        </div>
        {state === "active" && <div className={css.preview}>
          <Subheading>{suggest ? "Suggestions on demand" : title}</Subheading>
          <p>{preferences?.providerId} · {preferences?.deviceId}. {suggest ? "This preview cannot change your timeline." : description}</p>
          <label>Day (blank for yesterday)<input type="date" value={day} onChange={(event) => setDay(event.target.value)} /></label>
          <div className={css.line}><button className={primary} onClick={() => void perform({ action: "run", input: { date: day || "yesterday" } })}>
            {suggest ? "Preview suggestions" : runLabel}</button>
            {!settings.firstRun && !suggest && <button className={secondary} onClick={() => void perform({ action: "run", input: { date: day || "yesterday", dryRun: true } })}>Preview again</button>}
            {api.demo && <button className={secondary} onClick={() => void perform({ action: "quarantine-demo" })}>Simulate quarantine</button>}</div>
        </div>}
      </>}
      {draft && !pending && <>
        <Subheading>Actions for {draft.deviceId} · {draft.providerId}</Subheading>
        <div className={css.fields}>{(Object.keys(labels) as (keyof typeof labels)[]).map((key) => <label key={key} className={css.check}>
          <input type="checkbox" disabled={draft.suggestOnly && (key === "weekly" || key === "brief")} checked={draft.actions[key]} onChange={(e) => setDraft({ ...draft,
            ...(key === "assignments" && !e.target.checked ? { createProjects: false, createCategories: false } : {}), actions: { ...draft.actions, [key]: e.target.checked } })} />{labels[key]}</label>)}</div>
        {draft.suggestOnly && <p>Suggest only: on-demand previews, no automatic writes or schedules.</p>}
        {!draft.suggestOnly && draft.actions.assignments && <div className={css.fields}>
          {([ ["createProjects", "Create new projects"], ["createCategories", "Create new categories"] ] as const).map(([key, label]) =>
            <label className={css.check} key={key}><input type="checkbox" checked={!!draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />{label}</label>)}
        </div>}
        {catalog && !draft.suggestOnly && draft.actions.assignments && <Corrections key={draft.deviceId} api={api} draft={draft} catalog={catalog} update={setDraft} />}
        <Subheading>Data and schedule</Subheading>
        <div className={css.fields}>{([['watcherContext', 'Use permitted context from current and new watchers'], ['fullContext', 'Full context: cleaned titles and URL paths'], ['privateNotes', 'Include private notes'], ['onOpen', 'Yesterday when Daysplice opens'], ['nightly', 'Yesterday every night']] as const).map(([key, label]) =>
          <label key={key} className={css.check}><input type="checkbox" disabled={draft.suggestOnly && (key === "nightly" || key === "onOpen")} checked={draft[key] === true} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />{label}</label>)}</div>
        <div className={css.grid}>
          {draft.nightly && <label>Nightly time (reporting zone)<input type="time" value={draft.at} onChange={(e) => setDraft({ ...draft, at: e.target.value })} /></label>}
          <label>Completed sessions<select disabled={draft.suggestOnly} value={draft.periodicMinutes} onChange={(e) => setDraft({ ...draft, periodicMinutes: Number(e.target.value) as AutopilotPreferences["periodicMinutes"] })}>
            <option value="0">No periodic runs</option>{[30, 60, 120].map((m) => <option key={m} value={m}>Every {m} minutes</option>)}</select></label>
          <label>Calls per day<input type="number" min={1} max={24} value={draft.callsPerDay} onChange={(e) => setDraft({ ...draft, callsPerDay: Number(e.target.value) })} /></label>
          <label>KiB per day<input type="number" min={4} max={2048} value={draft.bytesPerDay / 1024} onChange={(e) => setDraft({ ...draft, bytesPerDay: Number(e.target.value) * 1024 })} /></label>
        </div>
        <div className={css.line}><button className={primary} onClick={() => {
          if (!autopilotPreferences.safeParse(draft).success) { setError("Select an action, a valid time, 1–24 calls and 4–2048 KiB."); return; }
          void perform({ action: "settings", input: { expectedRevision: revision, preferences: draft } });
        }}>Review permissions</button><button className={secondary} onClick={() => setDraft(undefined)}>Cancel</button></div>
      </>}
      {pending && <div className={css.preview}>
        <Subheading>{rollback ? "Review rollback" : preview ? "What Autopilot would do" : "Allow automatic changes?"}</Subheading>
        {preview ? <p>{rollback ? `Keep ${pending.data.retained} manually edited or protected items. Revert the selected unchanged items.` : counts(preview)}</p> : prefs && <>
          <p>{prefs.providerId} on {prefs.deviceId}: {(Object.keys(labels) as (keyof typeof labels)[]).filter((k) => prefs.actions[k]).map((k) => labels[k]).join(" · ")}.</p>
          {prefs.actions.assignments && prefs.learned?.map((match) => <p key={signalLabel(match)}>
            {signalLabel(match)} from {match.startsOn}: {[...(catalog?.projects ?? []), ...(catalog?.categories ?? [])].find((v) => v.id === match.targetId)?.name ?? match.targetId}
          </p>)}
          {prefs.suggestOnly && <p>Suggestions only. No changes can be applied.</p>}
          {(prefs.createProjects || prefs.createCategories) && <p>For completed days, send a separate naming packet with up to seven days of permitted groups and catalog names. It uses the same call and byte limits. Create up to {prefs.createProjects && "one project"}{prefs.createProjects && prefs.createCategories && " and "}{prefs.createCategories && "one category"} per run. No sessions or durations are sent for naming.</p>}
          <p>On demand{prefs.onOpen && ", on open"}{prefs.nightly && `, nightly at ${prefs.at}`}{!!prefs.periodicMinutes && `, every ${prefs.periodicMinutes} minutes`}. Up to {prefs.callsPerDay} calls and {prefs.bytesPerDay / 1024} KiB per day.</p>
          <p>Shares durations, permitted times, apps, domains and catalog names{prefs.watcherContext && ", permitted fields from current and new watchers"}{prefs.fullContext && ", cleaned window titles and minimized URL paths"}{prefs.privateNotes ? ", including private notes" : ", excluding private notes"}. Your CLI may send these to a hosted model.</p>
          <p>Excludes private browsing, password managers and excluded activity. Never changes captured evidence, entries, notes or manual decisions. Review the first run before any edits.</p>
        </>}
        {preview && pending.data.details?.filter((detail) => detail.runId === preview.id && (!rollback || (pending.command.action === "rollback" &&
          (!pending.command.input.itemIds || pending.command.input.itemIds.includes(detail.id))))).map((detail) => <p key={detail.id}>{detail.text}</p>)}
        <div className={css.line}>{!(preview && !rollback && prefs?.suggestOnly) && <button className={primary} onClick={confirm}>{rollback ? "Confirm rollback" : preview ? "Apply this run" : "Enable Autopilot"}</button>}
          <button className={secondary} onClick={() => setPending(undefined)}>Cancel</button></div>
      </div>}
      {!pending && !draft && runs.length > 0 && <><Subheading>Run history</Subheading>{runs.map((run) => <div key={run.id} id={`run-${run.id}`} tabIndex={-1} className={css.preview}>
        <strong>{run.date} · {run.status} · {run.trigger}</strong><p>{counts(run)} · {run.calls} calls</p>
        {run.flags?.map((flag) => <p key={flag}>{notices[flag]}</p>)}
        {(run.reason || run.rejected > 0) && <p>Needs you: {run.reason ?? "check suggestions"} · {run.rejected} rejected</p>}
        {run.status === "applied" && <><button className={secondary} onClick={() => void perform({ action: "rollback", id: run.id, input: {} })}>Undo this Autopilot run</button>
          <details><summary>Review individual changes</summary>
            {data.details?.filter((detail) => detail.runId === run.id && !run.items.some((item) => item.id === detail.id))
              .map((detail) => <p key={detail.id}>{detail.text}</p>)}
            {run.items.map((item, i) => <div key={item.id} className={css.line}>
            <span>{data.details?.find((d) => d.id === item.id && d.runId === run.id)?.text ?? `${item.kind} ${i + 1}`}</span>
            {item.reverted ? <span>Reverted</span> : <button className={secondary} onClick={() => void perform({ action: "rollback", id: run.id, input: { itemIds: [item.id] } })}>Revert {item.kind} {i + 1}</button>}</div>)}</details></>}
      </div>)}</>}
    </fieldset>
  </div>;
}
