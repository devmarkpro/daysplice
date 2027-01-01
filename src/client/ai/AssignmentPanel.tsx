import { useEffect, useRef, useState } from "react";
import { RULES_APPLY_SCOPE_WARNING, type AiPacketPreviewResponseV1, type AssignmentRuleDraftInputV1 } from "../../contracts/index.ts";
import type { AssignmentReview, AssignmentResults } from "../../contracts/aiAssignments.ts";
import { formatDurationMs, formatLocalDateInTimeZone, formatLocalTimeInTimeZone } from "../../domain/index.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector } from "./PayloadInspector.tsx";
import buttons from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

type Catalog = ReadonlyMap<string, { name: string }>;
type Item = AssignmentResults["items"][number];
interface Props {
  api: AiDataApi; deviceId: string; date: string; zone: string; blocked: boolean;
  projects: Catalog; categories: Catalog; onEdit: (rule: AssignmentRuleDraftInputV1) => void;
}

function RuleSample({ item, projects, categories, disabled, onEdit, decide, zone }: Pick<Props, "projects" | "categories" | "onEdit" | "zone"> & {
  item: Item; disabled: boolean; decide: (action: AssignmentReview["action"], items: Item[]) => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const { rule, sample, field } = item;
  if (!rule || !sample) return null;
  const condition = rule.conditions[0];
  const current = sample.summary.ruleMatchCounts.find((row) => row.ruleId === rule.id);
  const catalog = field === "project" ? projects : categories;
  const name = (id: string | null) => id ? catalog.get(id)?.name ?? "Unavailable" : "Unassigned";
  const key = field === "project" ? "projectId" : "categoryId";
  return <div className={css.preview}>
    <strong>{condition?.field}: {condition?.value} → {item.name}</strong>
    <p>{item.rationale} · {item.handle}</p>
    <p>{current && current.categoryMatches + current.projectMatches} matches · {sample.summary.changedSpanCount} changes · {sample.summary.manualOverrideConflictCount} manual conflicts preserved</p>
    <details><summary>Before and after</summary>
      {sample.examples.map((ex) => <p key={ex.start}>{formatLocalDateInTimeZone(Date.parse(ex.start), zone)} {formatLocalTimeInTimeZone(ex.start, zone)} · {ex.site ?? ex.app}: {name(ex.before[key])} → {name(ex.after[key])}</p>)}
    </details>
    <label className={css.check}><input type="checkbox" checked={confirmed} disabled={disabled} onChange={(e) => setConfirmed(e.currentTarget.checked)} />
      {RULES_APPLY_SCOPE_WARNING}</label>
    <div className={buttons.actionGroup}>
      <button type="button" className={buttons.primaryButton} disabled={disabled || !confirmed} onClick={() => decide("apply-rule", [item])}>Accept rule</button>
      <button type="button" className={buttons.secondaryButton} disabled={disabled} onClick={() => onEdit(rule)}>Edit in rule builder</button>
      <button type="button" className={buttons.secondaryButton} disabled={disabled} onClick={() => decide("dismiss", [item])}>Dismiss rule</button>
    </div>
  </div>;
}

export function AssignmentPanel({ api, deviceId, date, zone, projects, categories, blocked, onEdit }: Props) {
  const [result, setResult] = useState<AssignmentResults>();
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1>();
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  const scope = { deviceId, date };
  const disabled = !!pending || blocked;
  useEffect(() => () => current.current?.abort(), []);
  async function act(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (pending) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(label); setNotice(""); setError("");
    try { await task(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load suggestions."); }
    finally { if (!controller.signal.aborted) setPending(""); }
  }
  async function read(signal: AbortSignal) {
    const data = await api.readAssignments(scope, signal);
    signal.throwIfAborted();
    setResult(data); setChecked({}); setPreview(undefined);
  }
  function generate() {
    void act(preview ? "Checking suggestions…" : "Preparing preview…", async (signal) => {
      if (!preview) {
        const { policy } = await api.load(signal);
        const packet = await api.preview({ date, basis: "edited", feature: "classify-rules", expectedRevision: policy.policyRevision });
        signal.throwIfAborted();
        setPreview(packet);
        return;
      }
      const { previewId, packetHash, rememberedApprovalActive: remember } = preview;
      setPreview(undefined);
      const data = await api.generateAssignments({ ...scope, approval: { previewId, packetHash, remember } }, signal);
      signal.throwIfAborted();
      if (data.error) setError(`${data.error.message} ${data.error.guidance}`);
      else { setResult(data); setChecked({}); if (!data.items.length) setNotice("No eligible suggestions for this day."); }
    });
  }
  function decide(action: AssignmentReview["action"], rows: Item[]) {
    void act("Saving your choices…", async (signal) => {
      const response = await api.reviewAssignments({ ...scope, action, ids: rows.map((r) => r.id),
        ...(action === "apply-rule" ? { allHistory: true, previewHash: rows[0]?.sample?.previewHash } : {}) });
      signal.throwIfAborted();
      setNotice(action === "dismiss" ? "Dismissed." : `Applied ${response.changed}. Undo restores the previous state.`);
      await read(signal);
    });
  }
  const assignments = result?.items.filter((r) => !r.rule) ?? [];
  const rules = result?.items.filter((r) => r.rule) ?? [];
  const selected = assignments.filter((r) => checked[r.id]);
  return <details className={css.panel} onToggle={(e) => { if (e.currentTarget.open && !result) void act("Loading suggestions…", read); }}>
    <summary>Suggest assignments and rules</summary>
    <div className={css.panel}>
      <p>Review unassigned time for {date}. Rules use a local sample of up to 14 days. Manual assignments take priority.</p>
      {blocked && <p>Save or discard pending changes first.</p>}
      {error && <div role="alert" className={buttons.errorBanner}>{error}
        <button type="button" className={buttons.secondaryButton} onClick={() => void act("Refreshing…", read)}>Refresh suggestions</button></div>}
      {(pending || notice) && <p role="status">{pending || notice}</p>}
      {result && !result.enabled && <p>Enable a provider in Settings → AI & MCP.</p>}
      {preview && <PayloadInspector preview={preview} busy={disabled} onRemember={(value) => setPreview({ ...preview, rememberedApprovalActive: value })} />}
      {pending === "Checking suggestions…" && <button type="button" className={buttons.secondaryButton} onClick={() => {
        current.current?.abort(); setPending(""); setNotice("Cancelled.");
      }}>Cancel</button>}
      {result?.enabled && <div><button type="button" disabled={disabled} className={buttons.primaryButton} onClick={generate}>
        {preview ? "Get suggestions" : "Preview assignments"}</button></div>}
      {!!assignments.length && <><div className={css.line}><h3>Only unassigned</h3>
        <button type="button" disabled={disabled || !selected.length} className={buttons.primaryButton} onClick={() => decide("assign", selected)}>
          Apply selected ({selected.length})</button></div><div className={css.assignmentGrid}>
        {assignments.map((row) => <div key={row.id} className={css.line}><div>
          <label className={css.check}><input type="checkbox" checked={!!checked[row.id]} disabled={disabled}
            onChange={(e) => setChecked({ ...checked, [row.id]: e.currentTarget.checked })} />
            {formatLocalTimeInTimeZone(row.start, zone)} · {row.field}: {row.name} · {formatDurationMs(row.durationMs)}</label>
          <p>{row.rationale} · {row.handle}</p></div>
          <button className={buttons.secondaryButton} type="button" disabled={disabled} onClick={() => decide("dismiss", [row])}>Dismiss</button>
        </div>)}
        </div></>}
      {!!rules.length && <><h3>Suggested rules</h3>{rules.map((item) => <RuleSample key={`${item.id}:${item.sample?.previewHash ?? ""}`} item={item}
        projects={projects} categories={categories} zone={zone} onEdit={onEdit} disabled={disabled} decide={decide} />)}</>}
    </div>
  </details>;
}
