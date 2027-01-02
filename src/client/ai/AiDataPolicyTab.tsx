import { useEffect, useRef, useState } from "react";
import {
  AI_DISCLOSURE_FIELD_KEYS, AI_EXCLUSION_TARGET_KINDS, AI_FEATURE_IDS, AI_MAX_EXCLUSION_RULES,
  AI_SUGGESTED_EXCLUSION_PRESETS_V1, aiExclusionRuleV1Schema, type AiDisclosurePolicyV1,
  type AiExclusionRuleV1, type AiFeatureIdV1, type AiPacketPreviewResponseV1,
  type PutAiDisclosurePolicyRequestV1, type ReportBasisV1,
} from "../../contracts/index.ts";
import styles from "../settings/SettingsView.module.css";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector, featureLabels, fieldLabels } from "./PayloadInspector.tsx";
import { WatcherSettings } from "./WatcherSettings.tsx";
import css from "./AiData.module.css";

interface Props {
  previewEpoch: number;
  api: AiDataApi;
  date: string | null;
  basis: ReportBasisV1;
  onDirtyChange: (dirty: boolean) => void;
}

function editable(policy: AiDisclosurePolicyV1): PutAiDisclosurePolicyRequestV1 {
  const { policyRevision, fields, exclusions, featureOverrides, privateBrowsingMode, maxPacketBytes } = policy;
  return { expectedRevision: policyRevision, fields, exclusions, featureOverrides, privateBrowsingMode, maxPacketBytes,
    watcherChoices: policy.watcherChoices, watcherContext: policy.watcherContext };
}

function Exclusions({ rules, change }: { rules: AiExclusionRuleV1[]; change: (rules: AiExclusionRuleV1[]) => void }) {
  const [pattern, setPattern] = useState("");
  const [kind, setKind] = useState<AiExclusionRuleV1["targetKind"]>("app");
  const [mode, setMode] = useState<AiExclusionRuleV1["mode"]>("omit");
  const [error, setError] = useState("");
  function add(items: readonly Omit<AiExclusionRuleV1, "id">[]) {
    const next = [...rules];
    for (const item of items) {
      const parsed = aiExclusionRuleV1Schema.safeParse({ ...item, id: crypto.randomUUID() });
      if (!parsed.success) {
        setError(kind === "domain" ? "Enter a domain like example.com without a path." : "Enter a name.");
        return;
      }
      if (next.some((rule) => rule.targetKind === parsed.data.targetKind && rule.pattern.toLowerCase() === parsed.data.pattern.toLowerCase())) continue;
      next.push(parsed.data);
    }
    if (next.length > AI_MAX_EXCLUSION_RULES) return setError(`You can add up to ${AI_MAX_EXCLUSION_RULES} exclusions.`);
    if (next.length === rules.length) return setError("Already excluded. Remove the existing rule to change its mode.");
    setError("");
    change(next);
    if (items.length === 1) setPattern("");
  }
  const custom = rules.filter((r) => !r.builtIn);
  const defaults = rules.filter((r) => r.builtIn);
  const row = (rule: AiExclusionRuleV1) => <div key={rule.id} className={css.line}>
    <span><strong>{rule.pattern}</strong> · {rule.targetKind} · {rule.mode === "omit" ? "Omit" : "Private"}</span>
    <button type="button" className={styles.secondaryButton} aria-label={`Remove ${rule.pattern}`}
      onClick={() => change(rules.filter((r) => r.id !== rule.id))}>Remove</button>
  </div>;
  return <div className={css.panel}>
    <div><h3>Exclusions</h3><p>Omit keeps only a combined duration. Private counts time as unnamed activity. Domains include subdomains.</p></div>
    <form className={css.panel} onSubmit={(e) => { e.preventDefault(); add([{ targetKind: kind, mode, pattern }]); }}>
      <div className={css.grid}>
        <label>Exclude<select value={kind} onChange={(e) => setKind(e.currentTarget.value as typeof kind)}>
          {AI_EXCLUSION_TARGET_KINDS.map((k) => <option key={k} value={k}>{k.charAt(0).toUpperCase() + k.slice(1)}</option>)}
        </select></label>
        <label>{kind === "domain" ? "Domain name" : "Exact name"}<input maxLength={200} value={pattern} required
          aria-describedby={error ? "exclusion-error" : undefined} onChange={(e) => { setPattern(e.currentTarget.value); setError(""); }} /></label>
        <label>Mode<select value={mode} onChange={(e) => setMode(e.currentTarget.value as typeof mode)}>
          <option value="omit">Omit</option><option value="private">Private</option>
        </select></label>
      </div>
      {error && <div id="exclusion-error" role="alert" className={styles.errorBanner}>{error}</div>}
      <div><button className={styles.secondaryButton} type="submit">Add exclusion</button></div>
    </form>
    <details><summary>Suggested exclusions</summary>
      {AI_SUGGESTED_EXCLUSION_PRESETS_V1.map((preset) => <div key={preset.id} className={css.line}>
        <div><strong>{preset.label}</strong><p>{preset.rules.map((r) => r.pattern).join(", ")} · {preset.rules[0]?.mode}</p></div>
        <button type="button" className={styles.secondaryButton} onClick={() => add(preset.rules)}>Add {preset.label.toLowerCase()}</button>
      </div>)}
    </details>
    {custom.length > 0 && <div>{custom.map(row)}</div>}
    <details><summary>Password managers ({defaults.length} exclusions)</summary>{defaults.map(row)}</details>
  </div>;
}

function PolicyEditor({ api, date, basis, previewEpoch, onDirtyChange, initial, reload }: Props & { initial: AiDisclosurePolicyV1; reload: () => void }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [feature, setFeature] = useState<AiFeatureIdV1>("daily-brief");
  const [custom, setCustom] = useState(false);
  const [selectedDay, setDay] = useState<string>();
  const day = selectedDay ?? date ?? "";
  const [inspected, setPreview] = useState<{ epoch: number; data: AiPacketPreviewResponseV1 }>();
  const preview = inspected?.epoch === previewEpoch && inspected.data.packet.basis === basis &&
    inspected.data.packet.range.localDates[0] === day ? inspected.data : undefined;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const alert = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(editable(saved)) !== JSON.stringify(editable(draft));
  const effective = { ...draft.fields, ...draft.featureOverrides[feature] };
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  function resetFeedback() { setError(""); setMessage(""); setPreview(undefined); }
  function change(patch: Partial<AiDisclosurePolicyV1>) {
    resetFeedback();
    setDraft({ ...draft, ...patch });
  }
  async function act(label: string, task: () => Promise<void>) {
    setBusy(label);
    setError("");
    setMessage("");
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Try again."); }
    finally { setBusy(""); }
  }
  async function save() {
    const { policy, revokedApprovalsCount } = await api.save(editable(draft));
    setSaved(policy);
    setDraft(policy);
    setMessage(revokedApprovalsCount ? "Saved. Previous approvals have been cleared." : "Data settings saved.");
  }
  async function inspect() {
    setPreview(undefined);
    const data = await api.preview({ feature, basis, expectedRevision: saved.policyRevision,
      ...(feature === "range-review" ? { period: { startDate: day, endDate: day, categoryId: null, projectId: null } } : { date: day }) });
    setPreview({ epoch: previewEpoch, data });
  }
  async function remember(checked: boolean) {
    if (!preview) return;
    const { previewId, packetHash } = preview;
    setPreview(undefined);
    const { policy } = await api.verify({ previewId, packetHash, remember: checked });
    setSaved(policy);
    setDraft(policy);
    setMessage(checked ? "Approval remembered for this feature and provider." : "Approval removed.");
    await inspect();
  }
  return <fieldset disabled={!!busy} className={css.panel}>
    <div><h3>What AI can see</h3><p>Preview a day locally. Your CLI may use a hosted model when you run an AI feature.</p></div>
    <div className={css.grid}>
      <label>Feature<select value={feature} onChange={(e) => { resetFeedback(); setFeature(e.currentTarget.value as AiFeatureIdV1); }}>
        {AI_FEATURE_IDS.map((id) => <option key={id} value={id}>{featureLabels[id]}</option>)}
      </select></label>
      <label>Edit fields for<select value={custom ? "feature" : "defaults"} onChange={(e) => setCustom(e.currentTarget.value === "feature")}>
        <option value="defaults">All features</option><option value="feature">This feature only</option>
      </select></label>
    </div>
    <div>
      <div className={css.fields}>
        {AI_DISCLOSURE_FIELD_KEYS.filter((key) => key !== "privateNotes" && (!custom || key !== "rulePatterns" || feature === "classify-rules")).map((key) => {
          const values = custom ? effective : draft.fields;
          return <label key={key} className={css.check}>
            <input type="checkbox" checked={values[key] === true} onChange={(e) => {
              const checked = e.currentTarget.checked;
              if (custom) change({ featureOverrides: { ...draft.featureOverrides,
                [feature]: { ...draft.featureOverrides[feature], [key]: checked } } });
              else change({ fields: { ...draft.fields, [key]: checked } });
            }} />{fieldLabels[key]}
          </label>;
        })}
      </div>
      <p>Durations are always included. URL paths require site domains. Queries and fragments stay local.</p>
      <label className={css.check}><input type="checkbox" checked={effective.privateNotes} onChange={(e) =>
        change({ featureOverrides: { ...draft.featureOverrides, [feature]: { ...draft.featureOverrides[feature], privateNotes: e.currentTarget.checked } } })} />
        Private notes for {featureLabels[feature]} only</label>
      {(draft.featureOverrides[feature] || draft.watcherChoices?.some((c) => c.feature === feature)) && <button type="button" className={styles.secondaryButton} onClick={() => {
        const { [feature]: _removed, ...rest } = draft.featureOverrides;
        change({ featureOverrides: rest, watcherChoices: draft.watcherChoices?.filter((c) => c.feature !== feature) });
      }}>Use defaults for {featureLabels[feature]}</button>}
    </div>
    <WatcherSettings discover={api.watchers} day={day} policy={draft} custom={custom} feature={feature} change={change} />
    <label>Private browsing<select value={draft.privateBrowsingMode} onChange={(e) => change({ privateBrowsingMode: e.currentTarget.value === "private" ? "private" : "omit" })}>
      <option value="omit">Omit</option><option value="private">Count as private browsing</option>
    </select></label>
    <Exclusions rules={draft.exclusions} change={(exclusions) => change({ exclusions })} />
    {error && <div className={styles.errorBanner} tabIndex={-1} ref={alert} role="alert">{error}
      <button type="button" className={styles.secondaryButton} onClick={reload}>Reload saved settings</button></div>}
    {dirty && <div className={styles.footerRow}>
      <span>Unsaved data settings</span>
      <div className={styles.actionGroup}>
        <button type="button" className={styles.secondaryButton} onClick={() => change(saved)}>Reset changes</button>
        <button type="button" className={styles.primaryButton} onClick={() => void act("Saving…", save)}>Save data settings</button>
      </div>
    </div>}
    {(busy || message) && <p role="status">{busy || message}</p>}
    <div className={css.line}>
      <label>Preview date<input type="date" value={day} onChange={(e) => { resetFeedback(); setDay(e.currentTarget.value); }} /></label>
      <button type="button" className={styles.primaryButton} disabled={dirty || !day} onClick={() => void act("Building preview…", inspect)}>Preview data</button>
    </div>
    <p>{dirty ? "Save or reset changes to preview." : `${basis === "observed" ? "Observed" : "Edited"} · ${featureLabels[feature]} · Nothing is sent by previewing.`}</p>
    {preview && <PayloadInspector key={preview.previewId} preview={preview} busy={!!busy}
      onRemember={(checked) => void act("Checking preview…", () => remember(checked))} />}
  </fieldset>;
}

export function AiDataPolicyTab(props: Props) {
  const [loaded, setLoaded] = useState<{ policy: AiDisclosurePolicyV1; version: number }>();
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const load = props.api.load;
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoaded({ policy: result.policy, version: reload });
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [load, reload]);
  const retry = () => { setError(false); setReload((v) => v + 1); };
  return <>
    {error && <div role="alert" className={styles.errorBanner}>Could not load data settings.
      <button type="button" className={styles.secondaryButton} onClick={retry}>Retry</button></div>}
    {loaded ? <PolicyEditor {...props} key={loaded.version} initial={loaded.policy} reload={retry} />
      : !error && <p role="status">Loading data settings…</p>}
  </>;
}
