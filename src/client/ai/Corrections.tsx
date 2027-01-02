import { addCalendarDays } from "../../domain/timeZone.ts";
import { useEffect, useId, useRef, useState } from "react";
import type { CorrectionResult, LearnedMatch } from "../../contracts/corrections.ts";
import type { AutopilotPreferences } from "../../contracts/autopilot.ts";
import { sameSignal } from "../../domain/corrections.ts";
import { formatDurationMs, type Category, type Project } from "../../domain/index.ts";
import { OrganizationPicker } from "../day-review/OrganizationPicker.tsx";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

export interface CorrectionCatalog { today: string | null; projects: readonly Project[]; categories: readonly Category[] }
export function signalLabel(m: LearnedMatch) {
  return `${m.app}${m.site ? ` on ${m.site}` : ""} · ${m.field}`;
}
export function Corrections({ api, draft, catalog, update }: {
  api: AiDataApi; draft: AutopilotPreferences; catalog: CorrectionCatalog; update: (value: AutopilotPreferences) => void;
}) {
  const id = useId();
  const [initial] = useState(() => draft.learned ?? []);
  const [found, setFound] = useState<LearnedMatch[]>([]);
  const [preview, setPreview] = useState<{ selection: LearnedMatch; result: CorrectionResult }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const active = draft.learned ?? [];
  const known = [...found, ...initial.filter((m) => !found.some((a) => sameSignal(a, m)))];
  const choices = [...active, ...known.filter((m) => !active.some((a) => sameSignal(m, a)))];
  useEffect(() => () => request.current?.abort(), []);

  function replace(m: LearnedMatch, value?: LearnedMatch) {
    const rest = active.filter((a) => !sameSignal(a, m));
    update({ ...draft, learned: value ? [...rest, value] : rest });
    setPreview(undefined);
    setMessage("");
  }

  async function review(selection?: LearnedMatch, confirm?: string) {
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusy(true);
    setMessage("");
    setPreview(undefined);
    try {
      const { policy } = await api.load(signal);
      signal.throwIfAborted();
      const current = selection && found.find((m) => sameSignal(m, selection));
      const result = await api.corrections({ deviceId: draft.deviceId, expectedRevision: policy.policyRevision,
        selection: current && selection ? { ...selection, startsOn: current.startsOn } : selection, confirm }, signal);
      signal.throwIfAborted();
      setFound(result.suggestions);
      if (result.applied) setMessage("Applied this week's corrections. Undo the batch in Run history.");
      else if (selection) setPreview({ selection, result });
      else if (!result.suggestions.length) setMessage("No consistent edits on two separate days in the last seven days.");
    } catch {
      if (!signal.aborted) setMessage("Could not verify these corrections. Check the device and find corrections again.");
    } finally { if (!signal.aborted) setBusy(false); }
  }

  return <fieldset className={css.panel} disabled={busy} aria-label="Learn from corrections">
    <h4>Learn from corrections</h4>
    <p>Find matching edits on at least two days. This check stays on your device and sends nothing to the provider.</p>
    <div><button className={styles.secondaryButton} onClick={() => void review()}>Find repeated corrections</button></div>
    {choices.map((m, index) => {
      const label = signalLabel(m);
      const saved = active.includes(m);
      const items = m.field === "project" ? catalog.projects : catalog.categories;
      return <div className={css.preview} key={JSON.stringify([m.app, m.site, m.field])}>
        <label className={css.check}><input type="checkbox" checked={saved} disabled={!saved && active.length >= 20}
          onChange={() => replace(m, saved ? undefined : m)} />{label} from {m.startsOn}</label>
        <p>You made matching {m.field} choices on {m.evidenceDays} separate days.</p>
        <OrganizationPicker id={`${id}-${index}`} label={`Target for ${label}`} kind={m.field} filter options={[]}
          items={items.filter((item) => !item.archivedAt)} value={m.targetId} disabled={!saved}
          onChange={(targetId) => replace(m, { ...m, targetId, startsOn: catalog.today && catalog.today >= m.startsOn ? addCalendarDays(catalog.today, 1) : m.startsOn })} />
        {found.some((v) => sameSignal(v, m)) && <div className={css.line}>
          <button className={styles.secondaryButton} onClick={() => void review(m)}>Fix similar this week</button>
        </div>}
        {preview && sameSignal(preview.selection, m) && <div className={css.line}>
          <span>{preview.result.count} unassigned intervals · {formatDurationMs(preview.result.durationMs)}</span>
          <button className={styles.primaryButton} disabled={!preview.result.count}
            onClick={() => void review(m, preview.result.hash ?? undefined)}>Apply this week only</button>
        </div>}
      </div>;
    })}
    {choices.length > 0 && <p>Check a match and review permissions to use it on future runs. Uncheck and save to stop using it. Earlier work changes only if you apply a separate preview.</p>}
    <div role="status">{busy ? "Checking local edits…" : message}</div>
  </fieldset>;
}
